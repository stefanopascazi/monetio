// Worker entry point (systemd service on the VPS): schedules jobs one at a time until SIGTERM.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, statfs } from "node:fs/promises";
import { hostname } from "node:os";
import postgres from "postgres";
import { cleanUrl, sslFor } from "../../../scripts/db/ssl.ts";
import { createEnableBankingClient } from "../../../lib/banking/enable-banking/client.ts";
import { openSecret } from "../../../lib/banking/secrets.ts";
import type { ISODate } from "../../../lib/domain/types.ts";
import { probeBankAccount } from "./bank/probe.ts";
import { reconcileReport } from "./bank/report.ts";
import { planRematch } from "../../../lib/banking/sync/run.ts";
import { createPostgresBankSyncStore } from "./bank/store.ts";
import { parseConfig } from "./config.ts";
import { noopReporter } from "./errors/reporter.ts";
import { createSentryReporter } from "./errors/sentry.ts";
import { WORKER_RELEASE } from "./release.ts";
import { createHeartbeat } from "./heartbeat.ts";
import { createPostgresLockStore } from "./jobs/lock.ts";
import { createJobs } from "./jobs/registry.ts";
import { runJob } from "./jobs/run-job.ts";
import { createPostgresJobRunStore } from "./jobs/runs.ts";
import { createLogger, errorMessage } from "./logger.ts";
import { createPostgresCleanStopWriter, recordCleanStop } from "./metrics/clean-stop.ts";
import { createMetricsLoop, createPostgresSampleWriter } from "./metrics/loop.ts";
import { createVpsSampler } from "./metrics/sampler.ts";
import { createSchemaGate, migrationApplied, REQUIRED_MIGRATION } from "./schema.ts";
import { createSerialQueue } from "./scheduler/queue.ts";
import { createScheduler } from "./scheduler/scheduler.ts";

/** Grace period for the running job before exiting anyway (systemd TimeoutStopSec is longer). */
const SHUTDOWN_GRACE_MS = 20_000;

const log = createLogger();
const config = parseConfig(process.env);
const reporter = config.sentryDsn ? createSentryReporter(config.sentryDsn, WORKER_RELEASE) : noopReporter;

// Manual delivery check, run by hand on the VPS: node worker.mjs --sentry-test
if (process.argv.includes("--sentry-test")) {
  const result = await reporter.sendTest();
  log(result.delivered ? "info" : "error", "sentry test", { ...result });
  process.exit(result.delivered ? 0 : 1);
}
const sql = postgres(cleanUrl(config.databaseUrl), { ssl: sslFor(config.databaseUrl), max: 2, onnotice: () => {} });
const jobs = createJobs(sql, config);

// One run of a single job, ignoring its schedule (local tests, manual catch-up): --run-once bank-sync
const runOnce = process.argv[process.argv.indexOf("--run-once") + 1];
if (process.argv.includes("--run-once")) {
  const job = jobs.find((j) => j.name === runOnce);
  if (!job) {
    log("error", "unknown job", { job: runOnce, jobs: jobs.map((j) => j.name) });
    process.exit(1);
  }
  let ok = true;
  try {
    await job.run({ log, signal: new AbortController().signal, now: new Date() });
  } catch (error) {
    ok = false;
    log("error", "job failed", { job: job.name, error: errorMessage(error) });
  }
  await sql.end({ timeout: 5 });
  process.exit(ok ? 0 : 1);
}

// Read-only look at what the bank returns for each linked account: --bank-probe
if (process.argv.includes("--bank-probe")) {
  if (!config.bankKeys) throw new Error("BANK_KEYS_SECRET is not set");
  const store = createPostgresBankSyncStore(sql);
  for (const t of await store.listTargets()) {
    const client = createEnableBankingClient({ appId: t.appId, privateKeyPem: openSecret(t.privateKeySealed, config.bankKeys, t.userId) });
    const result = await probeBankAccount(t.uid, client, new Date().toISOString().slice(0, 10) as ISODate);
    console.log(JSON.stringify({ bankAccount: t.bankAccountId, ...result }, null, 2));
  }
  await sql.end({ timeout: 5 });
  process.exit(0);
}

// Read-only replay of the reconciliation engine on stored movements: --reconcile-report [YYYY-MM-DD]
if (process.argv.includes("--reconcile-report")) {
  const arg = process.argv[process.argv.indexOf("--reconcile-report") + 1];
  const since = (arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)) as ISODate;
  const store = createPostgresBankSyncStore(sql);
  for (const line of await reconcileReport(sql, store, await store.listTargets(), since)) console.log(line);
  await sql.end({ timeout: 5 });
  process.exit(0);
}

// Re-matching of stored movements only, no bank call (#144): --rematch-only [--dry-run]
if (process.argv.includes("--rematch-only")) {
  const dry = process.argv.includes("--dry-run");
  const store = createPostgresBankSyncStore(sql);
  const today = new Date().toISOString().slice(0, 10) as ISODate;
  for (const t of await store.listTargets()) {
    const plan = await planRematch(t, store, today);
    for (const mg of plan.merges) log("info", "rematch", { account: t.accountId, source: mg.source, bookedOn: mg.movement.bookedOn, amountCents: mg.movement.amountCents, expectations: mg.transactionIds.length, reasons: mg.reasons });
    // An undoable sync batch, like the merges a normal sync makes.
    if (!dry && plan.merges.length) await store.apply(t, [], plan.virtuals, plan.merges);
  }
  await sql.end({ timeout: 5 });
  process.exit(0);
}

const shutdown = new AbortController();
const queue = createSerialQueue((job, error) => {
  log("error", "unhandled job error", { job, error: errorMessage(error) });
  reporter.capture(error, { job });
});
const deps = {
  locks: createPostgresLockStore(sql),
  reporter,
  heartbeat: createHeartbeat(config.heartbeatUrls, (job, error) => log("warn", "heartbeat failed", { job, error: errorMessage(error) })),
  log,
  holder: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
  shutdown: shutdown.signal,
  bootedAt: Date.now(),
  schemaReady: createSchemaGate(REQUIRED_MIGRATION, migrationApplied(sql), log),
  runs: createPostgresJobRunStore(sql),
};
const startedAt = new Date(Date.now() - process.uptime() * 1000);
const scheduler = createScheduler({ jobs, queue, tickMs: config.tickMs, runJob: (job) => runJob(job, deps) });
// Machine metrics for the console (#104); only where /proc exists (the VPS, WSL), not on Windows or macOS.
const metrics = existsSync("/proc/stat")
  ? createMetricsLoop({
      sample: createVpsSampler({
        readFile: (path) => readFile(path, "utf8"),
        statfs: (path) => statfs(path),
        rss: () => process.memoryUsage.rss(),
        now: () => new Date(),
        startedAt,
        release: WORKER_RELEASE ?? null,
      }),
      write: createPostgresSampleWriter(sql),
      schemaReady: deps.schemaReady,
      log,
    })
  : null;

async function stop(signal: string) {
  log("info", "worker stopping", { signal });
  scheduler.stop();
  metrics?.stop();
  shutdown.abort();
  await Promise.race([queue.idle(), new Promise((r) => setTimeout(r, SHUTDOWN_GRACE_MS))]);
  // The restart that follows is planned (#156): no crash push for it.
  await recordCleanStop(createPostgresCleanStopWriter(sql), startedAt, log);
  await Promise.all([sql.end({ timeout: 5 }), reporter.flush(2_000)]);
  process.exit(0);
}

process.once("SIGTERM", () => void stop("SIGTERM"));
process.once("SIGINT", () => void stop("SIGINT"));

log("info", "worker started", { jobs: jobs.map((j) => j.name), holder: deps.holder, migration: REQUIRED_MIGRATION });
scheduler.start();
metrics?.start();

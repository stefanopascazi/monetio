// admin_health job section over failures and hourly success aggregates (migration 0055), in rolled-back transactions.
// The worker store is tested in packages/worker/src/jobs/runs.db.test.ts.
// Run on the local stack: npm run test:db. Skipped everywhere else (see localTestDbUrl).
import postgres, { type Sql, type TransactionSql } from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { cleanUrl, sslFor } from "../../scripts/db/ssl.ts";
import { localTestDbUrl } from "./local-db.ts";

const url = localTestDbUrl(process.env);
const sql: Sql | null = url ? postgres(cleanUrl(url), { ssl: sslFor(url), max: 1, onnotice: () => {} }) : null;
afterAll(async () => {
  await sql?.end();
});

class Rollback extends Error {}

/** Runs `fn` as a fresh sysadmin on empty run tables, always rolled back. */
async function asSysadmin(fn: (tx: TransactionSql) => Promise<void>) {
  await sql!
    .begin(async (tx) => {
      const [{ id }] = await tx<{ id: string }[]>`insert into auth.users (id, email) values (gen_random_uuid(), 'admin@example.com') returning id`;
      await tx`insert into sysadmins (user_id) values (${id})`;
      await tx`delete from job_runs`;
      await tx`delete from job_runs_hourly`;
      await tx`delete from job_locks`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated" })}, true)`;
      await tx`select set_config('request.jwt.claim.sub', ${id}, true)`;
      await fn(tx);
      throw new Rollback();
    })
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
}

type JobHealth = { job: string; last_run: { status: string; duration_ms: number; error: string | null } | null; runs_24h: number; failures_24h: number; avg_duration_ms_24h: number | null };

async function health(tx: TransactionSql) {
  await tx`set local role authenticated`;
  const [{ h }] = await tx`select admin_health() as h`;
  await tx`reset role`;
  return h as { jobs: JobHealth[]; recent_failures: { job: string }[] };
}

describe.skipIf(!sql)("admin_health jobs", () => {
  it("combines success aggregates and failures in the last 24 hours", async () => {
    await asSysadmin(async (tx) => {
      // 59 successes in the last hour bucket (1 run at 300 ms, last), 10 two days ago (out of the window).
      await tx`insert into job_runs_hourly (job, hour, runs, total_ms, max_ms, last_started_at, last_duration_ms)
               values ('push-deliver', date_trunc('hour', now()), 59, 5900, 300, now() - interval '1 minute', 300),
                      ('push-deliver', date_trunc('hour', now()) - interval '48 hours', 10, 1000, 100, now() - interval '48 hours', 100)`;
      await tx`insert into job_runs (job, started_at, duration_ms, status, error, holder)
               values ('push-deliver', now() - interval '10 minutes', 1000, 'failed', 'boom', 'w1')`;
      const { jobs, recent_failures } = await health(tx);
      expect(jobs).toEqual([
        expect.objectContaining({
          job: "push-deliver",
          runs_24h: 60,
          failures_24h: 1,
          avg_duration_ms_24h: 115,
          last_run: expect.objectContaining({ status: "success", duration_ms: 300, error: null }),
        }),
      ]);
      expect(recent_failures).toEqual([expect.objectContaining({ job: "push-deliver" })]);
    });
  });

  it("reports a failure as last run when it is the latest, and zero runs for idle jobs", async () => {
    await asSysadmin(async (tx) => {
      await tx`insert into job_runs_hourly (job, hour, runs, total_ms, max_ms, last_started_at, last_duration_ms)
               values ('backup', date_trunc('hour', now()) - interval '72 hours', 1, 9000, 9000, now() - interval '72 hours', 9000)`;
      await tx`insert into job_runs (job, started_at, duration_ms, status, error, holder)
               values ('backup', now() - interval '30 hours', 50, 'failed', 'disk full', 'w1')`;
      const [backup] = (await health(tx)).jobs;
      expect(backup).toMatchObject({ job: "backup", runs_24h: 0, failures_24h: 0, avg_duration_ms_24h: null, last_run: { status: "failed", error: "disk full" } });
    });
  });
});

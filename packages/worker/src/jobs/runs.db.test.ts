// Job run store (migration 0055) against a real database, in rolled-back transactions.
// Run on the local stack: npm run test:db. Skipped everywhere else (see localTestDbUrl).
import postgres, { type Sql, type TransactionSql } from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { cleanUrl, sslFor } from "../../../../scripts/db/ssl.ts";
import { localTestDbUrl } from "../../../../supabase/tests/local-db.ts";
import { createPostgresJobRunStore, type JobRun } from "./runs.ts";

const url = localTestDbUrl(process.env);
const sql: Sql | null = url ? postgres(cleanUrl(url), { ssl: sslFor(url), max: 1, onnotice: () => {} }) : null;
afterAll(async () => {
  await sql?.end();
});

class Rollback extends Error {}

/** Runs `fn` on empty run tables, always rolled back. */
async function withEmptyRuns(fn: (tx: TransactionSql) => Promise<void>) {
  await sql!
    .begin(async (tx) => {
      await tx`delete from job_runs`;
      await tx`delete from job_runs_hourly`;
      await fn(tx);
      throw new Rollback();
    })
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
}

const run = (startedAt: string, durationMs: number, status: JobRun["status"] = "success"): JobRun => ({
  job: "push-deliver",
  startedAt: new Date(startedAt),
  durationMs,
  status,
  error: status === "failed" ? "x".repeat(400) : null,
  holder: "w1",
});

describe.skipIf(!sql)("job run store", () => {
  it("folds successes into one row per job and hour and keeps failures one by one", async () => {
    await withEmptyRuns(async (tx) => {
      const store = createPostgresJobRunStore(tx as unknown as Sql);
      await store.record(run("2026-12-01T10:05:00Z", 40));
      await store.record(run("2026-12-01T10:30:00Z", 100));
      // Out of order: must not replace the last run.
      await store.record(run("2026-12-01T10:10:00Z", 10));
      await store.record(run("2026-12-01T11:00:00Z", 5));
      await store.record(run("2026-12-01T10:20:00Z", 70, "failed"));

      const hours = await tx`select hour, runs, total_ms, max_ms, last_started_at, last_duration_ms from job_runs_hourly order by hour`;
      expect(hours.map((h) => ({ ...h, total_ms: Number(h.total_ms) }))).toEqual([
        { hour: new Date("2026-12-01T10:00:00Z"), runs: 3, total_ms: 150, max_ms: 100, last_started_at: new Date("2026-12-01T10:30:00Z"), last_duration_ms: 100 },
        { hour: new Date("2026-12-01T11:00:00Z"), runs: 1, total_ms: 5, max_ms: 5, last_started_at: new Date("2026-12-01T11:00:00Z"), last_duration_ms: 5 },
      ]);
      const failures = await tx`select status, duration_ms, length(error) as len from job_runs`;
      expect(failures).toEqual([{ status: "failed", duration_ms: 70, len: 300 }]);
    });
  });

  it("purges failures and hourly aggregates older than the cut-off", async () => {
    await withEmptyRuns(async (tx) => {
      const store = createPostgresJobRunStore(tx as unknown as Sql);
      await store.record(run("2026-11-01T09:59:00Z", 1));
      await store.record(run("2026-11-01T10:00:00Z", 1));
      await store.record(run("2026-11-01T09:00:00Z", 1, "failed"));
      await store.record(run("2026-11-01T11:00:00Z", 1, "failed"));
      expect(await store.purge(new Date("2026-11-01T10:30:00Z"))).toBe(2);
      const [{ hours }] = await tx`select count(*)::int as hours from job_runs_hourly`;
      const [{ failures }] = await tx`select count(*)::int as failures from job_runs`;
      // The 10:00 bucket holds runs newer than the cut-off, so it stays.
      expect({ hours, failures }).toEqual({ hours: 1, failures: 1 });
    });
  });
});

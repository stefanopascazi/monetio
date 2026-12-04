import type { Sql } from "postgres";
import type { Job } from "./types.ts";

/** Run history is kept this long for the sysadmin console (#47): failures and hourly success aggregates. */
export const JOB_RUNS_RETENTION_DAYS = 30;

export interface JobRun {
  job: string;
  startedAt: Date;
  durationMs: number;
  status: "success" | "failed";
  error: string | null;
  holder: string;
}

export interface JobRunStore {
  record(run: JobRun): Promise<void>;
  /** Deletes failures and success aggregates older than `before`; returns how many rows. */
  purge(before: Date): Promise<number>;
}

/** Start of the UTC hour containing `at`: the aggregation bucket of successful runs. */
export function hourBucket(at: Date): Date {
  return new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000);
}

/**
 * Failures go to `job_runs` one row each; successes are folded into `job_runs_hourly` (migration 0055),
 * so jobs running every minute add one row per hour instead of sixty.
 */
export function createPostgresJobRunStore(sql: Sql): JobRunStore {
  return {
    async record(run) {
      const durationMs = Math.max(0, Math.round(run.durationMs));
      if (run.status === "failed") {
        await sql`
          insert into job_runs (job, started_at, duration_ms, status, error, holder)
          values (${run.job}, ${run.startedAt}, ${durationMs}, 'failed', ${run.error?.slice(0, 300) ?? null}, ${run.holder})`;
        return;
      }
      await sql`
        insert into job_runs_hourly (job, hour, runs, total_ms, max_ms, last_started_at, last_duration_ms)
        values (${run.job}, ${hourBucket(run.startedAt)}, 1, ${durationMs}, ${durationMs}, ${run.startedAt}, ${durationMs})
        on conflict (job, hour) do update set
          runs = job_runs_hourly.runs + 1,
          total_ms = job_runs_hourly.total_ms + excluded.total_ms,
          max_ms = greatest(job_runs_hourly.max_ms, excluded.max_ms),
          last_duration_ms = case when excluded.last_started_at >= job_runs_hourly.last_started_at
                                  then excluded.last_duration_ms else job_runs_hourly.last_duration_ms end,
          last_started_at = greatest(job_runs_hourly.last_started_at, excluded.last_started_at)`;
    },
    async purge(before) {
      const failures = await sql`delete from job_runs where started_at < ${before}`;
      const hours = await sql`delete from job_runs_hourly where hour < ${hourBucket(before)}`;
      return failures.count + hours.count;
    },
  };
}

/** Daily cleanup of the run history. */
export function createJobRunsPurgeJob(store: JobRunStore): Job {
  return {
    name: "job-runs-purge",
    intervalMs: 60 * 60_000,
    timeoutMs: 5 * 60_000,
    isDue: (last, now) => !last || now.getTime() - last.getTime() >= 24 * 3_600_000,
    async run(ctx) {
      const removed = await store.purge(new Date(ctx.now.getTime() - JOB_RUNS_RETENTION_DAYS * 86_400_000));
      if (removed) ctx.log("info", "job runs purged", { removed });
    },
  };
}

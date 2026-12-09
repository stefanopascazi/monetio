import type { Sql } from "postgres";
import { errorMessage, type Logger } from "../logger.ts";
import { isSchemaNotReady } from "../schema.ts";

/** Writing the record must not eat into systemd's TimeoutStopSec. */
export const CLEAN_STOP_TIMEOUT_MS = 3_000;

export type CleanStopWriter = (workerStartedAt: Date) => Promise<void>;

/** Inserts into worker_clean_stops (migration 0056). */
export function createPostgresCleanStopWriter(sql: Sql): CleanStopWriter {
  return async (startedAt) => {
    await sql`insert into worker_clean_stops (worker_started_at) values (${startedAt}) on conflict (worker_started_at) do nothing`;
  };
}

/**
 * Records that this process stopped on a signal (#156), so the restart that follows raises no crash push.
 * Never throws: a failure only means the restart is reported as unexpected.
 */
export async function recordCleanStop(write: CleanStopWriter, startedAt: Date, log: Logger, timeoutMs = CLEAN_STOP_TIMEOUT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    await Promise.race([write(startedAt), timeout]);
    return true;
  } catch (error) {
    if (!isSchemaNotReady(error)) log("warn", "clean stop not recorded", { error: errorMessage(error) });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

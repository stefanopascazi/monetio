import type { Sql } from "postgres";
import { TRASH_RETENTION_DAYS } from "../../../../lib/domain/trash.ts";
import type { Job } from "./types.ts";

export interface TrashPurgeStore {
  /** Empties trash items deleted before `before`; returns how many. Bank tombstones stay. */
  purge(before: Date): Promise<number>;
}

export function createPostgresTrashPurgeStore(sql: Sql): TrashPurgeStore {
  return {
    async purge(before) {
      const rows = await sql`delete from trash_items where deleted_at < ${before} returning id`;
      return rows.length;
    },
  };
}

/** Daily emptying of the trash: items older than 30 days can no longer be restored. */
export function createTrashPurgeJob(store: TrashPurgeStore): Job {
  return {
    name: "trash-purge",
    intervalMs: 60 * 60_000,
    timeoutMs: 5 * 60_000,
    isDue: (last, now) => !last || now.getTime() - last.getTime() >= 24 * 3_600_000,
    async run(ctx) {
      const purged = await store.purge(new Date(ctx.now.getTime() - TRASH_RETENTION_DAYS * 86_400_000));
      if (purged) ctx.log("info", "trash purged", { purged });
    },
  };
}

// Pure check: which dumped auth tables the target's GoTrue cannot take as they are.
import type { CopyBlock } from "./toc.ts";

export interface AuthCompat {
  /** Empty in the backup but missing (or missing columns) in the target: safe to leave out. */
  skipped: string[];
  /** Same mismatch with rows in the backup: loading them would fail or lose data. */
  blocking: string[];
  /** Operator-facing description of each mismatch, keyed by table. */
  reasons: Record<string, string>;
}

/**
 * Supabase keeps upgrading GoTrue: a target older than the backup lacks tables or columns
 * (e.g. auth.custom_oauth_providers.client_auth_method, GoTrue v2.199).
 */
export function checkAuthTables(blocks: CopyBlock[], targetColumns: Record<string, string[]>): AuthCompat {
  const result: AuthCompat = { skipped: [], blocking: [], reasons: {} };
  for (const block of blocks) {
    if (block.schema !== "auth") continue;
    const columns = targetColumns[block.table];
    const missing = columns ? block.columns.filter((c) => !columns.includes(c)) : [];
    if (columns && !missing.length) continue;
    const reason = columns ? `colonne assenti: ${missing.join(", ")}` : "tabella assente";
    result.reasons[block.table] = block.rows > 0 ? `${reason}, ${block.rows} righe` : reason;
    (block.rows > 0 ? result.blocking : result.skipped).push(block.table);
  }
  return result;
}

/** "table (reason)" list for messages. */
export function describeTables(tables: string[], reasons: Record<string, string>): string {
  return tables.map((t) => `${t} (${reasons[t]})`).join("; ");
}

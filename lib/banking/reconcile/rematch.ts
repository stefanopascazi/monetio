// Re-matching of bank movements already stored as new (#144): a movement imported before its
// expectation existed (or before this engine) is merged into it when the engine is sure.
// Uncertain cases are left alone here; the "Da abbinare" page proposes them (#146).
import type { BankMovement } from "../sync/normalize.ts";
import { matchMovements } from "./assign.ts";
import type { Candidate, MatchContext, MatchReason } from "./types.ts";

/** Days back a stored movement is still re-evaluated on each sync. */
export const REMATCH_DAYS = 35;

/**
 * Plain bank row (no rule, no transfer), or an item still waiting in "Da rivedere" (`source: "review"`,
 * id of the queue item). `categoryId`: set by a person or by the category matches.
 */
export type LooseRow = { id: string; movement: BankMovement; categoryId: string | null; source?: "row" | "review" };

export type Merge = { rowId: string; source: "row" | "review"; movement: BankMovement; transactionIds: string[]; score?: number; reasons?: MatchReason[] };

/**
 * Merges for loose rows against the expectations not taken by this sync (`taken`).
 * The row's own category counts as identity evidence, besides the account's learned matches.
 */
export function rematchLoose(rows: LooseRow[], candidates: Candidate[], ctx: MatchContext, taken: ReadonlySet<string> = new Set()): Merge[] {
  if (!rows.length) return [];
  const rowIds = new Set(rows.map((r) => r.id));
  // Expectations only: the loose rows themselves and anything already settled are not candidates.
  const open = candidates.filter((c) => !rowIds.has(c.id) && !taken.has(c.id) && !c.bankRef && c.fromRule);
  if (!open.length) return [];
  const categories = new Map(rows.map((r) => [r.movement.ref, r.categoryId]));
  const withRowCategory: MatchContext = { ...ctx, categoryOf: (m) => categories.get(m.ref) ?? ctx.categoryOf?.(m) ?? null };
  const decisions = matchMovements(
    rows.map((r) => r.movement),
    open,
    [],
    withRowCategory,
  );
  const out: Merge[] = [];
  decisions.forEach((d, i) => {
    if (d.type === "reconcile") out.push({ rowId: rows[i].id, source: rows[i].source ?? "row", movement: d.movement, transactionIds: d.transactionIds, score: d.score, reasons: d.reasons });
  });
  return out;
}

/** Ids an earlier step of the sync already reconciled or proposed. */
export function takenIds(decisions: { type: string; transactionIds?: string[]; candidateId?: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const d of decisions) {
    for (const id of d.transactionIds ?? []) out.add(id);
    if (d.candidateId) out.add(d.candidateId);
  }
  return out;
}

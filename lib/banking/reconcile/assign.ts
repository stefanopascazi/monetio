// Global assignment of bank movements to expectations (#144). Strongest evidence first across the
// whole sync, so the result does not depend on the order the bank lists movements in:
// 1. exact single matches, 2. exact cumulative payments, 3. close amounts, 4. possible duplicates.
import { batchCombos, pickBatch } from "../sync/batch.ts";
import type { BankMovement } from "../sync/normalize.ts";
import { dayGap, type Edge, type EdgeTier, pairAllowed, RULE_WINDOW_DAYS, scoreEdge } from "./score.ts";
import type { Candidate, Decision, MatchContext, MatchReason } from "./types.ts";

/** A close-amount match is applied alone only when it beats the runner-up by this much. */
export const AUTO_MARGIN = 0.1;

type Pick = { i: number; e: Edge };

/** Stable tie-break independent of input order. */
const tieKey = (m: BankMovement, e: Edge) => `${m.ref}\u0000${e.candidateId}`;

/**
 * One decision per movement, in input order; every candidate is used at most once across the batch.
 * `knownRefs`: references already handled elsewhere (e.g. waiting in the review queue).
 */
export function matchMovements(movements: BankMovement[], candidates: Candidate[], knownRefs: Iterable<string> = [], ctx: MatchContext = {}): Decision[] {
  const synced = new Set([...candidates.map((c) => c.bankRef).filter((r): r is string => !!r), ...knownRefs]);
  const open = candidates.filter((c) => !c.bankRef);
  const out: Decision[] = new Array(movements.length);
  const pending = new Set<number>();

  movements.forEach((m, i) => {
    if (synced.has(m.ref)) out[i] = { type: "skip", movement: m };
    else {
      synced.add(m.ref);
      pending.add(i);
    }
  });

  const edges = new Map<number, Edge[]>();
  for (const i of pending) edges.set(i, open.map((c) => scoreEdge(movements[i], c, ctx)).filter((e): e is Edge => !!e));
  const used = new Set<string>();
  const free = (i: number, tier: EdgeTier) => edges.get(i)!.filter((e) => e.tier === tier && !used.has(e.candidateId));
  const decide = (i: number, d: Decision) => {
    out[i] = d;
    pending.delete(i);
  };

  // 1. Exact: the globally closest pair first; two equally close candidates make the movement ambiguous.
  for (;;) {
    let best: Pick | null = null;
    for (const i of pending)
      for (const e of free(i, "exact"))
        if (!best || e.dayGap < best.e.dayGap || (e.dayGap === best.e.dayGap && tieKey(movements[i], e) < tieKey(movements[best.i], best.e))) best = { i, e };
    if (!best) break;
    const { i, e } = best;
    if (free(i, "exact").filter((x) => x.dayGap === e.dayGap).length > 1) {
      decide(i, { type: "review", movement: movements[i], reason: "ambiguous", candidateId: null });
      continue;
    }
    used.add(e.candidateId);
    decide(i, { type: "reconcile", movement: movements[i], transactionIds: [e.candidateId], score: e.score, reasons: e.reasons });
  }

  // 2. Several rule expectations adding up exactly to the bank amount: one cumulative payment.
  const byDate = [...pending].sort((a, b) => movements[a].bookedOn.localeCompare(movements[b].bookedOn) || movements[a].ref.localeCompare(movements[b].ref));
  for (const i of byDate) {
    const m = movements[i];
    const items = open.filter((c) => !used.has(c.id) && c.fromRule && dayGap(c.bookedOn, m.bookedOn) <= RULE_WINDOW_DAYS && pairAllowed(m, c, ctx));
    const batch = pickBatch(batchCombos(m.amountCents, m.bookedOn, items));
    if (batch === "ambiguous") decide(i, { type: "review", movement: m, reason: "ambiguous", candidateId: null });
    else if (batch) {
      for (const c of batch) used.add(c.id);
      const own = m.counterpartyIban ? ctx.accountByIban?.get(m.counterpartyIban) : undefined;
      const reasons: MatchReason[] = ["exact_amount", "batch", ...(own && batch.every((c) => c.counterpartId === own) ? (["iban"] as const) : [])];
      decide(i, { type: "reconcile", movement: m, transactionIds: batch.map((c) => c.id), score: 1, reasons });
    }
  }

  // 3. Close amounts, best score first: applied alone with identity evidence and a clear winner, else proposed.
  const near: Pick[] = [];
  for (const i of pending) for (const e of free(i, "near")) near.push({ i, e });
  near.sort((a, b) => b.e.score - a.e.score || tieKey(movements[a.i], a.e).localeCompare(tieKey(movements[b.i], b.e)));
  for (const { i, e } of near) {
    if (!pending.has(i) || used.has(e.candidateId)) continue;
    const runnerUp = free(i, "near")
      .filter((x) => x.candidateId !== e.candidateId)
      .sort((a, b) => b.score - a.score)[0];
    const clear = !runnerUp || e.score - runnerUp.score >= AUTO_MARGIN;
    used.add(e.candidateId);
    const m = movements[i];
    decide(
      i,
      e.identity && clear
        ? { type: "reconcile", movement: m, transactionIds: [e.candidateId], score: e.score, reasons: e.reasons }
        : { type: "review", movement: m, reason: "amount_differs", candidateId: e.candidateId, score: e.score, reasons: e.reasons },
    );
  }

  // 4. Same amount and close date on a manual movement with other text: maybe entered by hand.
  for (const i of byDate.filter((x) => pending.has(x))) {
    const dup = free(i, "duplicate").sort((a, b) => a.dayGap - b.dayGap || a.candidateId.localeCompare(b.candidateId))[0];
    if (!dup) continue;
    used.add(dup.candidateId);
    decide(i, { type: "review", movement: movements[i], reason: "possible_duplicate", candidateId: dup.candidateId, score: dup.score, reasons: dup.reasons });
  }

  for (const i of pending) out[i] = { type: "insert", movement: movements[i] };
  return out;
}

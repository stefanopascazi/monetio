// Fee rows (#160): a payment recorded with a fee (child row) is often paid by two bank movements,
// the payment and the fee. Once the payment is reconciled, the fee movement belongs to its fee row.
import type { ISODate } from "../../domain/types.ts";
import type { BankMovement } from "../sync/normalize.ts";
import type { LooseRow, Merge } from "./rematch.ts";
import { dayGap } from "./score.ts";
import type { Candidate, Decision } from "./types.ts";

/** Days the fee movement may sit from the bank date of its payment. */
export const FEE_WINDOW_DAYS = 3;

/** Fee row of a payment: `parentId` is the payment, `bankRef` set once reconciled. */
export type FeeRow = { id: string; parentId: string; bookedOn: ISODate; amountCents: number; bankRef: string | null };

/** Bank date of each payment reconciled by this sync, merged now, or already reconciled before. */
function paymentDates(candidates: Candidate[], decisions: Decision[], merges: Merge[]): Map<string, ISODate> {
  const out = new Map<string, ISODate>();
  for (const c of candidates) if (c.bankRef) out.set(c.id, c.bookedOn);
  for (const d of decisions) if (d.type === "reconcile") for (const id of d.transactionIds) out.set(id, d.movement.bookedOn);
  for (const m of merges) for (const id of m.transactionIds) out.set(id, m.movement.bookedOn);
  return out;
}

type Free = { movement: BankMovement; take: (feeId: string, reasons: Merge["reasons"]) => void };

/**
 * Turns the fee movements of reconciled payments into reconciliations of their open fee rows:
 * a new movement (insert) becomes a reconcile, a stored loose row becomes a merge.
 * Same amount only, within FEE_WINDOW_DAYS of the payment's bank date; closest day wins.
 */
export function pairFees(
  fees: FeeRow[],
  candidates: Candidate[],
  decisions: Decision[],
  merges: Merge[],
  loose: LooseRow[] = [],
): { decisions: Decision[]; merges: Merge[] } {
  const open = fees.filter((f) => !f.bankRef);
  if (!open.length) return { decisions, merges };
  const paid = paymentDates(candidates, decisions, merges);
  const outDecisions = [...decisions];
  const outMerges = [...merges];
  const merged = new Set(merges.map((m) => m.rowId));
  const free: Free[] = [];
  outDecisions.forEach((d, i) => {
    if (d.type !== "insert" || d.pairWith) return;
    free.push({ movement: d.movement, take: (feeId, reasons) => (outDecisions[i] = { type: "reconcile", movement: d.movement, transactionIds: [feeId], score: 1, reasons }) });
  });
  for (const r of loose) {
    if (merged.has(r.id)) continue;
    free.push({ movement: r.movement, take: (feeId, reasons) => outMerges.push({ rowId: r.id, source: r.source ?? "row", movement: r.movement, transactionIds: [feeId], score: 1, reasons }) });
  }
  const used = new Set<Free>();
  for (const fee of [...open].sort((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.id.localeCompare(b.id))) {
    const on = paid.get(fee.parentId);
    if (!on) continue;
    let best: { f: Free; gap: number } | null = null;
    for (const f of free) {
      if (used.has(f) || f.movement.amountCents !== fee.amountCents) continue;
      const gap = dayGap(on, f.movement.bookedOn);
      if (gap > FEE_WINDOW_DAYS) continue;
      if (!best || gap < best.gap || (gap === best.gap && f.movement.ref < best.f.movement.ref)) best = { f, gap };
    }
    if (!best) continue;
    used.add(best.f);
    best.f.take(fee.id, ["exact_amount", best.gap === 0 ? "same_day" : "close_date", "fee"]);
  }
  return { decisions: outDecisions, merges: outMerges };
}

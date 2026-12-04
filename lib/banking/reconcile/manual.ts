// Recording a due item by hand (#144): if the bank already brought that payment as a plain movement,
// the person is asked whether it is the same one instead of recording it twice.
import type { ISODate } from "../../domain/types.ts";
import type { BankMovement } from "../sync/normalize.ts";
import { RULE_WINDOW_DAYS, scoreEdge } from "./score.ts";
import type { Candidate, ExpectationSchedule } from "./types.ts";

/** Plain bank row on one of the entry's accounts (no rule, no transfer). */
export type BankRowOption = { id: string; accountId: string; bookedOn: ISODate; amountCents: number; description: string; categoryId: string | null };

export type ManualEntry = {
  accountId: string;
  counterpartAccountId: string | null;
  /** Signed from accountId's side. */
  amountCents: number;
  description: string;
  categoryId: string | null;
  schedule: ExpectationSchedule;
  /** Due date and the payment date the person entered: the bank row may sit near either. */
  dates: ISODate[];
};

/** Most suggestions shown: more would be guesswork. */
export const MAX_BANK_OPTIONS = 3;

/** Earliest and latest bank date worth loading for the entry. */
export function optionWindow(dates: ISODate[]): { from: ISODate; to: ISODate } {
  const sorted = [...dates].sort();
  const shift = (d: ISODate, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10) as ISODate;
  return { from: shift(sorted[0], -RULE_WINDOW_DAYS), to: shift(sorted[sorted.length - 1], RULE_WINDOW_DAYS) };
}

/** Bank rows that may be this entry's payment, best first. Close amounts count: the person decides. */
export function bankRowOptions(entry: ManualEntry, rows: BankRowOption[]): BankRowOption[] {
  const scored: { row: BankRowOption; score: number }[] = [];
  for (const row of rows) {
    const ours = row.accountId === entry.accountId;
    if (!ours && row.accountId !== entry.counterpartAccountId) continue;
    const movement: BankMovement = { ref: row.id, bookedOn: row.bookedOn, amountCents: row.amountCents, description: row.description, counterpartyIban: null };
    let best: number | null = null;
    for (const date of entry.dates) {
      const candidate: Candidate = {
        id: "entry",
        bookedOn: date,
        amountCents: ours ? entry.amountCents : -entry.amountCents,
        description: entry.description,
        fromRule: true,
        bankRef: null,
        counterpartId: ours ? entry.counterpartAccountId : entry.accountId,
        schedule: entry.schedule,
        categoryId: entry.categoryId,
      };
      const edge = scoreEdge(movement, candidate, { categoryOf: () => row.categoryId });
      if (edge && (best === null || edge.score > best)) best = edge.score;
    }
    if (best !== null) scored.push({ row, score: best });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id))
    .slice(0, MAX_BANK_OPTIONS)
    .map((s) => s.row);
}

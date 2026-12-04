// Virtual expectations (#144): `due` rule and contribution occurrences not recorded yet. They exist
// only in the agenda until someone confirms them, so without this the bank movement paying them could
// never match. Reconciling one records it (booked, with the bank reference and amount).
import type { DueEntry } from "../../domain/schedule.ts";
import type { ISODate } from "../../domain/types.ts";
import type { Candidate } from "./types.ts";

export const VIRTUAL_PREFIX = "v:";
export const isVirtualId = (id: string) => id.startsWith(VIRTUAL_PREFIX);

/** Candidates for the account from the agenda's due entries dated within [from, to]. */
export function virtualCandidates(entries: DueEntry[], accountId: string, from: ISODate, to: ISODate): Candidate[] {
  return entries
    .filter((e) => (e.accountId === accountId || e.counterpartAccountId === accountId) && e.date >= from && e.date <= to)
    .map((e) => {
      const ours = e.accountId === accountId;
      return {
        id: `${VIRTUAL_PREFIX}${e.key}`,
        bookedOn: e.date,
        // Signed from the synced account's side: an incoming transfer is the other leg of the entry.
        amountCents: ours ? e.amountCents : -e.amountCents,
        description: e.description,
        fromRule: true,
        bankRef: null,
        counterpartId: ours ? e.counterpartAccountId : e.accountId,
        schedule: e.source === "contribution" ? ("contribution" as const) : e.estimate ? ("estimate" as const) : ("due" as const),
        estimated: e.estimated,
        categoryId: e.categoryId,
        entry: e,
        ruleRef: `${e.source === "rule" ? "r" : "c"}:${e.ruleId}`,
      };
    });
}

/** Entries behind the virtual candidates, by candidate id, for the writer. */
export function virtualEntries(candidates: Candidate[]): Record<string, DueEntry> {
  const out: Record<string, DueEntry> = {};
  for (const c of candidates) if (c.entry && isVirtualId(c.id)) out[c.id] = c.entry;
  return out;
}

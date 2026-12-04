// Transfers between two bank-fed accounts of the household (#144): the outflow on one and the inflow
// on the other arrive from two syncs as plain movements. A new movement with no expectation is paired
// with the opposite movement already stored on the other account, when the evidence says so.
import { normalizeDescription } from "../../import/dedup.ts";
import type { ISODate } from "../../domain/types.ts";
import { dayGap } from "./score.ts";
import type { Decision } from "./types.ts";

/** Days between the two legs (instant transfers: same day; others: a working day or two). */
export const PAIR_WINDOW_DAYS = 2;

/** Plain bank movement stored on another bank-fed account, not part of a transfer. */
export type OwnBankRow = { id: string; accountId: string; bookedOn: ISODate; amountCents: number; text: string; iban: string | null };

export type PairContext = {
  /** The synced account and its IBAN. */
  accountId: string;
  accountIban: string | null;
  accountByIban?: ReadonlyMap<string, string>;
  /** Household members' name words: a transfer between own accounts usually names the owner. */
  names?: ReadonlySet<string>;
};

const TRANSFER_WORDS = ["giroconto", "ricarica", "trasferimento", "paymentfrom", "topup", "transfer"];

function textEvidence(text: string, names: ReadonlySet<string>): boolean {
  const flat = normalizeDescription(text).replace(/ /g, "");
  return TRANSFER_WORDS.some((w) => flat.includes(w)) || [...names].some((n) => n.length >= 4 && flat.includes(n));
}

/** Insert decisions paired with their other leg get `pairWith`; everything else is returned as is. */
export function pairTransfers(decisions: Decision[], rows: OwnBankRow[], ctx: PairContext): Decision[] {
  const names = ctx.names ?? new Set<string>();
  const options = new Map<number, OwnBankRow[]>();
  decisions.forEach((d, i) => {
    if (d.type !== "insert") return;
    const m = d.movement;
    const own = m.counterpartyIban ? ctx.accountByIban?.get(m.counterpartyIban) : undefined;
    const fit = rows.filter((r) => r.accountId !== ctx.accountId && r.amountCents === -m.amountCents && dayGap(r.bookedOn, m.bookedOn) <= PAIR_WINDOW_DAYS && (!own || own === r.accountId));
    const strong = fit.filter((r) => own === r.accountId || (!!ctx.accountIban && r.iban === ctx.accountIban));
    const evidenced = strong.length ? strong : fit.filter(() => textEvidence(m.description, names)).concat(fit.filter((r) => textEvidence(r.text, names)));
    const unique = [...new Map(evidenced.map((r) => [r.id, r])).values()];
    if (unique.length === 1) options.set(i, unique);
  });
  // A stored movement claimed by two new ones pairs with neither: amount-only banks repeat amounts.
  const claims = new Map<string, number>();
  for (const [, [r]] of options) claims.set(r.id, (claims.get(r.id) ?? 0) + 1);
  return decisions.map((d, i) => {
    const r = options.get(i)?.[0];
    if (!r || d.type !== "insert" || claims.get(r.id) !== 1) return d;
    return { ...d, pairWith: { transactionId: r.id, accountId: r.accountId } };
  });
}

import type { MatchReason } from "@/lib/banking/reconcile/types";
import type { ExpectationKind, MatchBankRow, MatchExpectation } from "@/lib/data/bank-matching";
import { formatMoney } from "@monetio/ui";
import { dateLabel } from "@/lib/domain/dates";

/** What an expected movement is, in words. */
export const KIND_LABEL: Record<ExpectationKind, string> = {
  planned: "Previsto",
  due: "Scadenza",
  estimate: "Stima del mese",
  contribution: "Quota",
  manual: "Inserito a mano",
};

/** Second line of an expected movement: kind, transfer direction and date. */
export function expectationMeta(e: MatchExpectation): string {
  const transfer = e.counterpartName ? `giroconto ${e.amountCents >= 0 ? "da" : "verso"} ${e.counterpartName}` : null;
  return [KIND_LABEL[e.kind], transfer, dateLabel(e.bookedOn)].filter(Boolean).join(" · ");
}

/** Evidence of a proposal, as chips. */
export const REASON_LABEL: Record<MatchReason, string> = {
  exact_amount: "Importo esatto",
  close_amount: "Importo vicino",
  same_day: "Stesso giorno",
  close_date: "Data vicina",
  iban: "IBAN del conto di destinazione",
  text: "Testo della banca",
  category: "Stessa categoria",
  batch: "Pagamento cumulativo",
  history: "Come le volte scorse",
  fee: "Commissione del pagamento",
};

export type ManualSummary = {
  bankCents: number;
  expectedCents: number;
  /** Bank minus expected: what the expectations change by, since the bank counts. */
  diffCents: number;
  valid: boolean;
  /** Why the selection cannot be matched yet, or what will happen. */
  note: string;
};

/**
 * Live summary of a manual selection: one bank row with one or more expectations (the largest takes
 * any difference), or several bank rows with one expectation (it takes the first payment).
 */
export function manualSummary(rows: MatchBankRow[], expectations: MatchExpectation[]): ManualSummary {
  const bankCents = rows.reduce((s, r) => s + r.amountCents, 0);
  const expectedCents = expectations.reduce((s, e) => s + e.amountCents, 0);
  const base = { bankCents, expectedCents, diffCents: bankCents - expectedCents };
  if (!rows.length || !expectations.length) return { ...base, valid: false, note: "Spunta almeno un movimento atteso." };
  if (rows.length > 1 && expectations.length > 1) return { ...base, valid: false, note: "Più movimenti della banca vanno abbinati a un solo previsto." };
  const signs = new Set([...rows, ...expectations].map((x) => Math.sign(x.amountCents)));
  if (signs.size > 1) return { ...base, valid: false, note: "Entrate e uscite non si abbinano tra loro." };
  if (rows.length > 1) {
    const first = [...rows].sort((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.id.localeCompare(b.id))[0];
    return { ...base, valid: true, note: `${expectations[0].description} prende il pagamento del ${first.bookedOn.split("-").reverse().join("/")}; gli altri restano movimenti della banca con la sua categoria.` };
  }
  if (base.diffCents === 0) return { ...base, valid: true, note: "Gli importi coincidono." };
  const largest = [...expectations].sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents) || a.id.localeCompare(b.id))[0];
  if (Math.sign(largest.amountCents + base.diffCents) !== Math.sign(largest.amountCents)) return { ...base, valid: false, note: "La differenza è troppo grande per questo abbinamento." };
  return { ...base, valid: true, note: `Fa fede la banca: la differenza va su ${largest.description}.` };
}

/** Expectations a bank row may pay: same sign, closest amount first, then closest date. */
export function rankExpectations(row: MatchBankRow, expectations: MatchExpectation[]): MatchExpectation[] {
  const days = (d: string) => Math.abs(Date.parse(d) - Date.parse(row.bookedOn));
  return expectations
    .filter((e) => Math.sign(e.amountCents) === Math.sign(row.amountCents))
    .sort((a, b) => Math.abs(a.amountCents - row.amountCents) - Math.abs(b.amountCents - row.amountCents) || days(a.bookedOn) - days(b.bookedOn) || a.id.localeCompare(b.id));
}

/** Expectation already in a matched operation. */
export type MatchedItem = { id: string; description: string; amountCents: number };

/**
 * Live summary of expectations added to a matched operation: the bank amount stays, the largest
 * expectation already in it gives up what the new ones take.
 */
export function extendSummary(current: MatchedItem[], added: MatchExpectation[]): ManualSummary {
  const bankCents = current.reduce((s, i) => s + i.amountCents, 0);
  const addedCents = added.reduce((s, e) => s + e.amountCents, 0);
  const base = { bankCents, expectedCents: bankCents + addedCents, diffCents: -addedCents };
  if (!added.length) return { ...base, valid: false, note: "Spunta almeno un movimento atteso da aggiungere." };
  if (added.some((e) => Math.sign(e.amountCents) !== Math.sign(bankCents))) return { ...base, valid: false, note: "Entrate e uscite non si abbinano tra loro." };
  const largest = [...current].sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents) || a.id.localeCompare(b.id))[0];
  const left = largest.amountCents - addedCents;
  if (Math.sign(left) !== Math.sign(largest.amountCents)) return { ...base, valid: false, note: "La differenza è troppo grande per questo abbinamento." };
  return { ...base, valid: true, note: `Fa fede la banca: ${largest.description} scende a ${formatMoney(Math.abs(left))}.` };
}

/** The learned habit behind a proposal (#145), in words. */
export function learnedLabel(l: { samples: number; minCents: number; maxCents: number }): string {
  const times = l.samples === 1 ? "come l'ultima volta" : `come le ultime ${l.samples} volte`;
  const lo = Math.min(Math.abs(l.minCents), Math.abs(l.maxCents));
  const hi = Math.max(Math.abs(l.minCents), Math.abs(l.maxCents));
  return lo === hi ? `${times}: ${formatMoney(lo)}` : `${times}: tra ${formatMoney(lo)} e ${formatMoney(hi)}`;
}

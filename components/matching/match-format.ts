import type { MatchReason } from "@/lib/banking/reconcile/types";
import type { MatchBankRow, MatchExpectation } from "@/lib/data/bank-matching";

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
  if (!rows.length || !expectations.length) return { ...base, valid: false, note: "Scegli almeno un movimento della banca e un movimento previsto." };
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
  return { ...base, valid: true, note: `Fa fede la banca: ${largest.description} cambia della differenza.` };
}

/** Expectations a bank row may pay: same sign, closest amount first, then closest date. */
export function rankExpectations(row: MatchBankRow, expectations: MatchExpectation[]): MatchExpectation[] {
  const days = (d: string) => Math.abs(Date.parse(d) - Date.parse(row.bookedOn));
  return expectations
    .filter((e) => Math.sign(e.amountCents) === Math.sign(row.amountCents))
    .sort((a, b) => Math.abs(a.amountCents - row.amountCents) - Math.abs(b.amountCents - row.amountCents) || days(a.bookedOn) - days(b.bookedOn) || a.id.localeCompare(b.id));
}

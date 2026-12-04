// Text evidence for reconciliation: does the bank text mention the expectation (rule name)?
import { normalizeDescription } from "../../import/dedup.ts";

/** Words banks add to every transfer or card payment: they say nothing about the counterpart. */
const NOISE = new Set([
  "bonifico",
  "tramite",
  "internet",
  "banking",
  "instant",
  "pagamento",
  "payment",
  "from",
  "addebito",
  "accredito",
  "giroconto",
  "transfer",
  "carta",
  "quota",
  "spese",
  "conto",
  "favore",
  "ordine",
  "rata",
]);

/** Shorter words match too often inside other words. */
const MIN_TOKEN = 5;

/** Informative words of an expectation's description, minus noise and the given stop words (e.g. member names). */
export function keyTokens(description: string, stop: ReadonlySet<string> = new Set()): string[] {
  return [...new Set(normalizeDescription(description).split(" "))].filter((t) => t.length >= MIN_TOKEN && !/^\d+$/.test(t) && !NOISE.has(t) && !stop.has(t));
}

/**
 * Words of the expectation found in the bank text. Containment, not equality: banks glue words
 * together ("PascaziRisparmi") and truncate them.
 */
export function sharedTokens(bankText: string, expectation: string, stop: ReadonlySet<string> = new Set()): string[] {
  const hay = normalizeDescription(bankText).replace(/ /g, "");
  return keyTokens(expectation, stop).filter((t) => hay.includes(t));
}

/** Stop words from people's names: they appear in almost every transfer between own accounts. */
export function nameStopWords(names: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const n of names) for (const t of normalizeDescription(n).split(" ")) if (t) out.add(t);
  return out;
}

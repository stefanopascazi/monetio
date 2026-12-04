// Learned reconciliation profiles (#145): what the bank movements that paid a rule looked like.
// Deterministic statistics over the account's own history (confirmed, manual and edited matches
// alike): amount band, day offset, bank words and counterparty IBANs. Nothing leaves the database.
import { normalizeDescription } from "../../import/dedup.ts";
import type { ISODate } from "../../domain/types.ts";
import { keyTokens } from "./text.ts";

/** Months of matches a profile is built from: older habits fade. */
export const PROFILE_MONTHS = 12;
/** Matches needed before amount band and day offset are trusted. */
export const MIN_SAMPLES = 2;
/** Margin around the learned amount band (relative to its edges). */
export const BAND_MARGIN = 0.1;

/** A matched expectation row: rule or contribution, the amount and day the bank gave it. */
export type HistoryRow = {
  /** `r:<rule id>` or `c:<contribution id>`, see ruleRef. */
  ruleRef: string;
  amountCents: number;
  /** Bank booking day. */
  bankOn: ISODate;
  /** Scheduled occurrence the row settled. */
  occurrenceOn: ISODate | null;
  bankDescription: string | null;
  counterpartyIban: string | null;
};

export type RuleProfile = {
  samples: number;
  /** Signed amounts seen (min ≤ max by value). */
  minCents: number;
  maxCents: number;
  /** Median of bank day minus occurrence day. */
  offsetDays: number;
  /** Bank words seen in most matches (at least two when there are two or more). */
  tokens: string[];
  ibans: string[];
};

/** Reference of the rule behind an expectation, shared by candidates and history. */
export const ruleRef = (recurringRuleId: string | null | undefined, contributionRuleId: string | null | undefined): string | null =>
  recurringRuleId ? `r:${recurringRuleId}` : contributionRuleId ? `c:${contributionRuleId}` : null;

const DAY_MS = 86_400_000;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};

/** Words of a bank text worth remembering: no codes, dates or amounts (anything with a digit). */
export const bankWords = (text: string, stop: ReadonlySet<string> = new Set()) => keyTokens(text, stop).filter((t) => !/\d/.test(t));

/** One profile per rule from its matched rows; member names never count as words. */
export function buildProfiles(history: HistoryRow[], stop: ReadonlySet<string> = new Set()): Map<string, RuleProfile> {
  const byRule = new Map<string, HistoryRow[]>();
  for (const h of history) byRule.set(h.ruleRef, [...(byRule.get(h.ruleRef) ?? []), h]);
  const out = new Map<string, RuleProfile>();
  for (const [ref, rows] of byRule) {
    const amounts = rows.map((r) => r.amountCents);
    const offsets = rows.filter((r) => r.occurrenceOn).map((r) => Math.round((Date.parse(r.bankOn) - Date.parse(r.occurrenceOn!)) / DAY_MS));
    // A word counts once per match; with several matches it must recur.
    const counts = new Map<string, number>();
    for (const r of rows) for (const w of new Set(bankWords(r.bankDescription ?? "", stop))) counts.set(w, (counts.get(w) ?? 0) + 1);
    const need = rows.length >= MIN_SAMPLES ? 2 : 1;
    out.set(ref, {
      samples: rows.length,
      minCents: Math.min(...amounts),
      maxCents: Math.max(...amounts),
      offsetDays: offsets.length ? median(offsets) : 0,
      tokens: [...counts].filter(([, n]) => n >= need).map(([w]) => w).sort(),
      ibans: [...new Set(rows.map((r) => r.counterpartyIban).filter((i): i is string => !!i))].sort(),
    });
  }
  return out;
}

/** The amount sits in the learned band, widened by BAND_MARGIN; needs MIN_SAMPLES matches. */
export function inBand(p: RuleProfile, amountCents: number): boolean {
  if (p.samples < MIN_SAMPLES) return false;
  const lo = Math.min(Math.abs(p.minCents), Math.abs(p.maxCents)) * (1 - BAND_MARGIN);
  const hi = Math.max(Math.abs(p.minCents), Math.abs(p.maxCents)) * (1 + BAND_MARGIN);
  return Math.sign(amountCents) === Math.sign(p.maxCents) && Math.abs(amountCents) >= lo && Math.abs(amountCents) <= hi;
}

/** Bank words of the profile found in the movement text (containment: banks glue words). */
export function profileWords(p: RuleProfile, bankText: string): string[] {
  const hay = normalizeDescription(bankText).replace(/ /g, "");
  return p.tokens.filter((t) => hay.includes(t));
}

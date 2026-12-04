// Evidence that one bank movement is one expectation: amount, date, counterpart IBAN, text, category.
// Deterministic and explainable: every edge carries the reasons that produced it.
import { normalizeDescription } from "../../import/dedup.ts";
import type { ISODate } from "../../domain/types.ts";
import type { BankMovement } from "../sync/normalize.ts";
import { inBand, MIN_SAMPLES, profileWords, type RuleProfile } from "./profiles.ts";
import { sharedTokens } from "./text.ts";
import { type Candidate, type MatchContext, type MatchReason, rejectionKey } from "./types.ts";

/** Days a rule booking may sit from the real bank date (weekends, value dates). */
export const RULE_WINDOW_DAYS = 5;
/** Days for a manual or imported movement recorded on a slightly different date. */
export const OTHER_WINDOW_DAYS = 2;
/** Relative gap still treated as "the same bill with a different amount" for fixed rules. */
export const AMOUNT_TOLERANCE = 0.2;
/** Estimates and contributions move more from month to month. */
export const ESTIMATE_TOLERANCE = 0.35;
/** With identity evidence (IBAN, text, category) the amount may move further: the user changed it. */
export const IDENTITY_TOLERANCE_FACTOR = 2.5;
export const MAX_TOLERANCE = 0.6;

/**
 * - `exact`: same amount, within the window (manual rows also need same text or day).
 * - `near`: rule expectation within the amount tolerance.
 * - `duplicate`: manual row with the same amount and close date but other text.
 */
export type EdgeTier = "exact" | "near" | "duplicate";

export type Edge = { candidateId: string; tier: EdgeTier; dayGap: number; score: number; reasons: MatchReason[]; identity: boolean };

const DAY_MS = 86_400_000;
export const dayGap = (a: ISODate, b: ISODate) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

export function tolerance(c: Pick<Candidate, "schedule" | "estimated">, identity: boolean): number {
  const base = c.schedule === "estimate" || c.schedule === "contribution" || c.estimated ? ESTIMATE_TOLERANCE : AMOUNT_TOLERANCE;
  return identity ? Math.min(MAX_TOLERANCE, base * IDENTITY_TOLERANCE_FACTOR) : base;
}

/**
 * Money sent to (or received from) an own account can only be a transfer with that account:
 * returns false when the IBAN names a household account other than the candidate's counterpart.
 */
export function ibanAllows(m: BankMovement, c: Candidate, ctx: MatchContext): boolean {
  const own = m.counterpartyIban ? ctx.accountByIban?.get(m.counterpartyIban) : undefined;
  return !own || own === c.counterpartId;
}

function identityReasons(m: BankMovement, c: Candidate, ctx: MatchContext): MatchReason[] {
  const out: MatchReason[] = [];
  const own = m.counterpartyIban ? ctx.accountByIban?.get(m.counterpartyIban) : undefined;
  if (own && own === c.counterpartId) out.push("iban");
  if (c.fromRule && sharedTokens(m.description, c.description, ctx.stopWords).length) out.push("text");
  const cat = c.categoryId ? ctx.categoryOf?.(m) : null;
  if (cat && cat === c.categoryId) out.push("category");
  return out;
}

const BONUS: Partial<Record<MatchReason, number>> = { iban: 0.3, text: 0.2, category: 0.2, history: 0.2 };

/** Days a learned amount-and-day pattern may miss by and still identify the rule. */
const HISTORY_DAY_SLACK = 2;
/** Amount score of an amount outside the default tolerance but inside the learned band. */
const BAND_SCORE = 0.8;

const shiftDays = (d: ISODate, n: number) => (n ? (new Date(Date.parse(d) + n * DAY_MS).toISOString().slice(0, 10) as ISODate) : d);

/**
 * The movement looks like the ones that paid this rule before (#145): same bank words, same
 * counterparty IBAN, or (for banks sending amounts only) an amount in the learned band on the learned day.
 */
function historyMatch(m: BankMovement, p: RuleProfile, shiftedGap: number): boolean {
  if (profileWords(p, m.description).length) return true;
  if (m.counterpartyIban && p.ibans.includes(m.counterpartyIban)) return true;
  return inBand(p, m.amountCents) && shiftedGap <= HISTORY_DAY_SLACK;
}

/** The edge between a movement and a free candidate of the same sign, or null when nothing links them. */
/** The pair may be considered at all: the IBAN does not exclude it and nobody rejected it. */
export const pairAllowed = (m: BankMovement, c: Candidate, ctx: MatchContext) => ibanAllows(m, c, ctx) && !ctx.rejected?.has(rejectionKey(m.ref, c.id));

export function scoreEdge(m: BankMovement, c: Candidate, ctx: MatchContext = {}): Edge | null {
  if (Math.sign(c.amountCents) !== Math.sign(m.amountCents) || !pairAllowed(m, c, ctx)) return null;
  const gap = dayGap(c.bookedOn, m.bookedOn);
  const exactAmount = c.amountCents === m.amountCents;
  const window = c.fromRule ? RULE_WINDOW_DAYS : OTHER_WINDOW_DAYS;
  const ids = identityReasons(m, c, ctx);
  const identity = ids.length > 0;
  const dateReason: MatchReason = gap === 0 ? "same_day" : "close_date";

  if (!c.fromRule) {
    if (!exactAmount) return null;
    const sameText = normalizeDescription(c.description) === normalizeDescription(m.description);
    if (gap <= window && (sameText || c.bookedOn === m.bookedOn)) {
      return { candidateId: c.id, tier: "exact", dayGap: gap, score: 1, reasons: ["exact_amount", dateReason, ...ids], identity };
    }
    if (gap <= window + 1) return { candidateId: c.id, tier: "duplicate", dayGap: gap, score: 0.5, reasons: ["exact_amount", "close_date", ...ids], identity };
    return null;
  }

  // Learned profile: the bank's usual day for this rule, its amount band and words (#145).
  const profile = c.ruleRef ? ctx.profiles?.get(c.ruleRef) : undefined;
  const shiftedGap = profile && profile.samples >= MIN_SAMPLES ? dayGap(shiftDays(c.bookedOn, profile.offsetDays), m.bookedOn) : gap;
  const ruleGap = Math.min(gap, shiftedGap);
  if (ruleGap > window) return null;
  const learned = !!profile && historyMatch(m, profile, shiftedGap);
  const allIds: MatchReason[] = learned ? [...ids, "history"] : ids;
  const known = allIds.length > 0;
  const amountGap = Math.abs(c.amountCents - m.amountCents) / Math.abs(c.amountCents);
  const tol = tolerance(c, known);
  const band = !!profile && inBand(profile, m.amountCents);
  if (amountGap > tol && !band) return null;
  const amountScore = exactAmount ? 1 : Math.max(amountGap <= tol ? 1 - amountGap / tol : 0, band ? BAND_SCORE : 0);
  const dateScore = 1 - ruleGap / (window + 1);
  const bonus = Math.min(0.5, allIds.reduce((s, r) => s + (BONUS[r] ?? 0), 0));
  const score = Math.min(1, Math.round((0.5 * amountScore + 0.3 * dateScore + bonus) * 1000) / 1000);
  return {
    candidateId: c.id,
    tier: exactAmount ? "exact" : "near",
    dayGap: ruleGap,
    score,
    reasons: [exactAmount ? "exact_amount" : "close_amount", ruleGap === 0 ? "same_day" : "close_date", ...allIds],
    identity: known,
  };
}

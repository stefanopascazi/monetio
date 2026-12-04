// Decides what each bank movement does to MonetIO: nothing (already synced), confirms one or more
// movements already recorded (typically by rules, booked or still planned), creates a new one, or
// goes to the "Da rivedere" queue when the evidence is not conclusive.
// The engine lives in ../reconcile (#144); this module keeps the sync's historical entry point.
export { matchMovements, AUTO_MARGIN } from "../reconcile/assign.ts";
export { AMOUNT_TOLERANCE, OTHER_WINDOW_DAYS, RULE_WINDOW_DAYS } from "../reconcile/score.ts";
export type { Candidate, Decision, MatchContext, MatchReason, ReviewReason } from "../reconcile/types.ts";

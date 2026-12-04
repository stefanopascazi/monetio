// "Da abbinare" proposals (#146): for each plain bank movement already in the ledger, the expectations
// it may pay, best first. The engine's own choice comes first (a cumulative payment included), then the
// other plausible expectations by score. Rejected pairs never show up (see MatchContext.rejected).
import { matchMovements } from "./assign.ts";
import type { LooseRow } from "./rematch.ts";
import { scoreEdge } from "./score.ts";
import type { Candidate, MatchContext, MatchReason } from "./types.ts";

/** Most options shown per bank movement: more would be guesswork. */
export const MAX_OPTIONS = 3;

/** What the history of the rule says (#145), shown with the proposal. */
export type LearnedNote = { samples: number; minCents: number; maxCents: number };
export type ProposalOption = { ids: string[]; score: number; reasons: MatchReason[]; amountCents: number; sure: boolean; learned?: LearnedNote };
export type Proposal = { row: LooseRow; options: ProposalOption[] };

const optionKey = (ids: string[]) => [...ids].sort().join("+");

/**
 * Proposals for the loose rows of one account against its open expectations (rows without a bank
 * reference, virtual occurrences included). The row's own category is identity evidence, as in the
 * sync's re-matching. Rows with nothing plausible are left out.
 */
export function buildProposals(rows: LooseRow[], candidates: Candidate[], ctx: MatchContext): Proposal[] {
  if (!rows.length) return [];
  const rowIds = new Set(rows.map((r) => r.id));
  const open = candidates.filter((c) => !c.bankRef && !rowIds.has(c.id));
  if (!open.length) return [];
  const byId = new Map(open.map((c) => [c.id, c]));
  const categories = new Map(rows.map((r) => [r.movement.ref, r.categoryId]));
  const withRowCategory: MatchContext = { ...ctx, categoryOf: (m) => categories.get(m.ref) ?? ctx.categoryOf?.(m) ?? null };
  const decisions = matchMovements(
    rows.map((r) => r.movement),
    open,
    [],
    withRowCategory,
  );
  // Expectations the engine is sure belong to another movement are not offered elsewhere.
  const sureElsewhere = (i: number) =>
    new Set(decisions.flatMap((d, j) => (j !== i && d.type === "reconcile" ? d.transactionIds : [])));
  const sum = (ids: string[]) => ids.reduce((s, id) => s + (byId.get(id)?.amountCents ?? 0), 0);

  const learnedFor = (ids: string[]): LearnedNote | undefined => {
    const ref = ids.length === 1 ? byId.get(ids[0])?.ruleRef : null;
    const p = ref ? ctx.profiles?.get(ref) : undefined;
    return p ? { samples: p.samples, minCents: p.minCents, maxCents: p.maxCents } : undefined;
  };
  const withLearned = (o: ProposalOption): ProposalOption => {
    const learned = o.reasons.includes("history") ? learnedFor(o.ids) : undefined;
    return learned ? { ...o, learned } : o;
  };

  const out: Proposal[] = [];
  rows.forEach((row, i) => {
    const d = decisions[i];
    const options: ProposalOption[] = [];
    if (d.type === "reconcile") options.push({ ids: d.transactionIds, score: d.score ?? 1, reasons: d.reasons ?? [], amountCents: sum(d.transactionIds), sure: true });
    else if (d.type === "review" && d.candidateId) options.push({ ids: [d.candidateId], score: d.score ?? 0, reasons: d.reasons ?? [], amountCents: sum([d.candidateId]), sure: false });
    const taken = sureElsewhere(i);
    const seen = new Set(options.map((o) => optionKey(o.ids)));
    const alternatives = open
      .filter((c) => !taken.has(c.id) && !seen.has(c.id))
      .map((c) => scoreEdge(row.movement, c, withRowCategory))
      .filter((e) => e !== null)
      .sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId));
    for (const e of alternatives) {
      if (options.length >= MAX_OPTIONS) break;
      options.push({ ids: [e.candidateId], score: e.score, reasons: e.reasons, amountCents: sum([e.candidateId]), sure: false });
    }
    if (options.length) out.push({ row, options: options.map(withLearned) });
  });
  return out;
}

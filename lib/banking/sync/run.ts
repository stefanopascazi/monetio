// One sync of one bank account: balance, booked movements since the last sync, matching, writes.
// Network and database are injected: the worker provides them, tests fake them.
import { addDays, todayISO } from "../../domain/dates.ts";
import type { PendingItem } from "../../domain/pending.ts";
import type { ISODate } from "../../domain/types.ts";
import type { BalanceResource, TransactionResource } from "../enable-banking/types.ts";
import { createMatcher } from "../../import/matches.ts";
import { virtualEntries } from "../reconcile/expectations.ts";
import { type OwnBankRow, PAIR_WINDOW_DAYS, pairTransfers } from "../reconcile/pairing.ts";
import { type FeeRow, pairFees } from "../reconcile/fees.ts";
import { buildProfiles, type HistoryRow } from "../reconcile/profiles.ts";
import { type LooseRow, type Merge, REMATCH_DAYS, rematchLoose, takenIds } from "../reconcile/rematch.ts";
import { nameStopWords } from "../reconcile/text.ts";
import type { DueEntry } from "../../domain/schedule.ts";
import { type CategoryHints, withMatchedCategories } from "./categories.ts";
import { assignExecutionDates, EMPTY_LEDGER, nextLedger, type PendingLedger } from "./execution.ts";
import { genericAmounts, type HistoryMovement, INFER_HISTORY_DAYS, withInferredDetails } from "./infer.ts";
import { type Candidate, type Decision, type MatchContext, matchMovements, RULE_WINDOW_DAYS } from "./match.ts";
import { normalizePending, normalizeTransactions, pickBalances } from "./normalize.ts";

export type SyncTarget = {
  bankAccountId: string;
  uid: string;
  userId: string;
  householdId: string;
  accountId: string;
  /** MonetIO account opening date: older movements are already in its opening balance. */
  openingDate: ISODate;
  /** First day chosen by the owner when confirming the preview; null before that. */
  syncFrom: ISODate | null;
  lastSyncedAt: Date | null;
  connectionCreatedAt: Date;
  /** Pending outflows seen by earlier syncs, to date movements when they are booked (#133). */
  pendingLedger?: PendingLedger | null;
};

export type SyncClient = {
  getBalances(uid: string): Promise<BalanceResource[]>;
  getTransactions(uid: string, dateFrom: string): Promise<TransactionResource[]>;
};

export type SyncStore = {
  /** Movements of the account from a date, bank refs already queued for review, and fee rows of payments (#160). */
  loadExisting(accountId: string, from: ISODate): Promise<{ candidates: Candidate[]; reviewRefs: string[]; fees?: FeeRow[] }>;
  /** Household account IBANs and member names: identity evidence for the matcher (#144). */
  loadMatchContext?(target: SyncTarget): Promise<MatchFacts>;
  /** Plain bank rows of the account from a date (no rule, no transfer), re-matched on each sync. */
  loadLooseRows?(accountId: string, from: ISODate): Promise<LooseRow[]>;
  /** Plain bank movements of the household's other bank-fed accounts from a date, for transfer pairing. */
  loadPairRows?(target: SyncTarget, from: ISODate): Promise<OwnBankRow[]>;
  /** Category matches of the account and the household categories. */
  loadCategoryHints?(target: SyncTarget): Promise<CategoryHints>;
  /** Categorised movements of the account with these amounts from a date, evidence for inference (#132). */
  loadInferenceHistory?(accountId: string, amounts: number[], from: ISODate): Promise<HistoryMovement[]>;
  /** `virtuals`: agenda entries behind virtual candidates, recorded when reconciled (#144). */
  /** `merges`: stored bank rows to merge into the expectations they pay. */
  apply(target: SyncTarget, decisions: Decision[], virtuals?: Record<string, DueEntry>, merges?: Merge[]): Promise<void>;
  /** MonetIO booked balance of the account, read after `apply`. */
  loadBookedBalance?(accountId: string): Promise<number>;
  saveStatus(bankAccountId: string, status: SyncStatus): Promise<void>;
};

/** `ibans`: [normalised IBAN, account id] of the household's accounts other than the synced one. */
/** `ownIban`: IBAN of the synced account, evidence when the other leg names it. */
/**
 * `rejected`: pairs a person rejected on the account (#146), as `rejectionKey` values.
 * `history`: the account's matched expectation rows, for the learned profiles (#145).
 */
export type MatchFacts = { ibans: [string, string][]; names: string[]; ownIban?: string | null; rejected?: string[]; history?: HistoryRow[] };

/** Matcher context from the household facts and the account's learned category matches. */
export function matchContext(facts: MatchFacts | null, hints: CategoryHints | null): MatchContext {
  const matcher = hints?.matches.length ? createMatcher(hints.matches, hints.categories) : null;
  const stopWords = facts ? nameStopWords(facts.names) : undefined;
  return {
    accountByIban: facts ? new Map(facts.ibans) : undefined,
    stopWords,
    profiles: facts?.history?.length ? buildProfiles(facts.history, stopWords) : undefined,
    categoryOf: matcher ? (m) => matcher(m.description, m.amountCents) : undefined,
    rejected: facts?.rejected?.length ? new Set(facts.rejected) : undefined,
  };
}

/**
 * Every bank movement enters the ledger (#146): the balance always equals the bank's. A movement the
 * engine is unsure about is stored as new and proposed on the "Da abbinare" page instead of queued.
 */
export function enterReviews(decisions: Decision[]): Decision[] {
  return decisions.map((d) => (d.type === "review" ? { type: "insert", movement: d.movement } : d));
}

export type BankBalance = { cents: number; date: ISODate | null };

/** `balance`: booked balance; `available`: what can be spent, pending card payments included. */
/** `pending`: movements the bank lists as not booked yet. */
/** `ledger`: pending outflows to keep for the next sync (#133). */
export type SyncStatus = { syncedAt: Date; balance: BankBalance | null; available?: BankBalance | null; pending?: PendingItem[]; ledger?: PendingLedger; error: string | null };

export type SyncCounts = { inserted: number; reconciled: number; review: number; skipped: number; merged?: number };

/** Days re-read on every sync: banks may book late or fix a movement. */
export const OVERLAP_DAYS = 7;
/** History fetched on the first sync before the consent date (CSV imports cover older months). */
export const FIRST_SYNC_DAYS = 30;

const iso = (d: Date) => d.toISOString().slice(0, 10) as ISODate;
const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b);

/** Oldest day a movement may be imported from: the opening date or the owner's choice, the later. */
export function syncFloor(target: Pick<SyncTarget, "openingDate" | "syncFrom">): ISODate {
  return target.syncFrom && target.syncFrom > target.openingDate ? target.syncFrom : target.openingDate;
}

export function syncFrom(target: SyncTarget): ISODate {
  const floor = syncFloor(target);
  // A day chosen by the owner and not synced yet (the preview): read exactly from there.
  if (!target.lastSyncedAt && target.syncFrom) return floor;
  const start = target.lastSyncedAt ? addDays(iso(target.lastSyncedAt), -OVERLAP_DAYS) : addDays(iso(target.connectionCreatedAt), -FIRST_SYNC_DAYS);
  return start < floor ? floor : start;
}

export function countDecisions(decisions: Decision[]): SyncCounts {
  const counts: SyncCounts = { inserted: 0, reconciled: 0, review: 0, skipped: 0 };
  for (const d of decisions) {
    if (d.type === "insert") counts.inserted++;
    else if (d.type === "reconcile") counts.reconciled++;
    else if (d.type === "review") counts.review++;
    else counts.skipped++;
  }
  return counts;
}

/** Decision counts plus what the bank returned, for the worker log. */
export type SyncResult = SyncCounts & { from: ISODate; fetched: number; balances: number; balanceTypes: string[]; pending: number };

export type SyncPlan = {
  from: ISODate;
  decisions: Decision[];
  balance: BankBalance | null;
  available: BankBalance | null;
  pending: PendingItem[];
  /** Ledger left once the new movements took their execution dates. */
  ledger: PendingLedger;
  /** Agenda entries behind the virtual candidates, by candidate id. */
  virtuals: Record<string, DueEntry>;
  /** Stored bank rows the engine is sure belong to an expectation. */
  merges: Merge[];
  fetched: number;
  balances: number;
  /** Balance types offered by the bank, logged to tell booked from available ones. */
  balanceTypes: string[];
};

/** Reads the bank and decides what each movement does, without writing anything. */
export async function planSync(
  target: SyncTarget,
  client: SyncClient,
  store: Pick<SyncStore, "loadExisting" | "loadCategoryHints" | "loadInferenceHistory" | "loadMatchContext" | "loadPairRows" | "loadLooseRows">,
): Promise<SyncPlan> {
  const from = syncFrom(target);
  const floor = syncFloor(target);
  const [balances, items] = await Promise.all([client.getBalances(target.uid), client.getTransactions(target.uid, from)]);
  // Some banks return more than asked (Trade Republic: always the latest 100): older movements were
  // settled by earlier syncs and fall outside the candidates loaded below.
  const start = from > floor ? from : floor;
  const movements = normalizeTransactions(items)
    .filter((m) => m.bookedOn >= start)
    .sort((a, b) => a.bookedOn.localeCompare(b.bookedOn));
  // Stored rows imported before their expectation existed are re-matched too: candidates reach back as far.
  const looseFrom = store.loadLooseRows ? maxDate(addDays(start, -REMATCH_DAYS), floor) : start;
  const [{ candidates, reviewRefs, fees = [] }, loose] = await Promise.all([
    store.loadExisting(target.accountId, addDays(looseFrom < from ? looseFrom : from, -RULE_WINDOW_DAYS)),
    store.loadLooseRows ? store.loadLooseRows(target.accountId, looseFrom) : Promise.resolve([] as LooseRow[]),
  ]);
  // Hints serve the matcher (category as identity evidence) and the movements inserted afterwards.
  const [hints, facts] =
    movements.length || loose.length ? await Promise.all([store.loadCategoryHints?.(target) ?? null, store.loadMatchContext?.(target) ?? null]) : [null, null];
  const ctx = matchContext(facts, hints);
  const matched = matchMovements(movements, candidates, reviewRefs, ctx);
  const rematched = rematchLoose(loose, candidates, ctx, takenIds(matched));
  // Fee movements of the payments reconciled above go to their fee rows, before any other use.
  const { decisions: entered, merges } = pairFees(fees, candidates, enterReviews(matched), rematched, loose);
  const pairRows = entered.some((d) => d.type === "insert") && store.loadPairRows ? await store.loadPairRows(target, addDays(start, -PAIR_WINDOW_DAYS)) : [];
  const paired = pairRows.length
    ? pairTransfers(entered, pairRows, { accountId: target.accountId, accountIban: facts?.ownIban ?? null, accountByIban: facts ? new Map(facts.ibans) : undefined, names: facts ? nameStopWords(facts.names) : undefined })
    : entered;
  const categorised = hints ? withMatchedCategories(paired, hints) : paired;
  const amounts = genericAmounts(categorised);
  const history = hints && amounts.length && store.loadInferenceHistory ? await store.loadInferenceHistory(target.accountId, amounts, addDays(from, -INFER_HISTORY_DAYS)) : [];
  const inferred = hints ? withInferredDetails(categorised, history, hints.categories) : categorised;
  const dated = assignExecutionDates(inferred, target.pendingLedger ?? EMPTY_LEDGER);
  const decisions = dated.decisions;
  const { booked, available } = pickBalances(balances);
  return {
    from,
    decisions,
    balance: booked && { cents: booked.cents, date: booked.date },
    available: available && { cents: available.cents, date: available.date },
    pending: normalizePending(items),
    ledger: dated.ledger,
    virtuals: virtualEntries(candidates),
    merges,
    fetched: items.length,
    balances: balances.length,
    balanceTypes: balances.map((b) => b.balance_type ?? "?"),
  };
}

/**
 * Re-matching alone, without reading the bank (#144): stored rows and queued items of the last
 * REMATCH_DAYS against the open expectations. Used to settle history right after a deploy.
 */
export async function planRematch(
  target: SyncTarget,
  store: Pick<SyncStore, "loadExisting" | "loadCategoryHints" | "loadMatchContext" | "loadLooseRows">,
  today: ISODate,
): Promise<{ merges: Merge[]; virtuals: Record<string, DueEntry> }> {
  if (!store.loadLooseRows) return { merges: [], virtuals: {} };
  const looseFrom = maxDate(addDays(today, -REMATCH_DAYS), syncFloor(target));
  const [{ candidates, fees = [] }, loose] = await Promise.all([store.loadExisting(target.accountId, addDays(looseFrom, -RULE_WINDOW_DAYS)), store.loadLooseRows(target.accountId, looseFrom)]);
  if (!loose.length) return { merges: [], virtuals: {} };
  const [hints, facts] = await Promise.all([store.loadCategoryHints?.(target) ?? null, store.loadMatchContext?.(target) ?? null]);
  const { merges } = pairFees(fees, candidates, [], rematchLoose(loose, candidates, matchContext(facts, hints)), loose);
  return { merges, virtuals: virtualEntries(candidates) };
}

/** Available minus booked balance (the bank's, else MonetIO's after the sync); null when unknown. */
async function pendingGap(target: SyncTarget, plan: SyncPlan, store: SyncStore): Promise<number | null> {
  if (!plan.available) return null;
  if (plan.balance) return plan.available.cents - plan.balance.cents;
  return store.loadBookedBalance ? plan.available.cents - (await store.loadBookedBalance(target.accountId)) : null;
}

export async function syncBankAccount(target: SyncTarget, client: SyncClient, store: SyncStore, now: Date): Promise<SyncResult> {
  const plan = await planSync(target, client, store);
  await store.apply(target, plan.decisions, plan.virtuals, plan.merges);
  const ledger = nextLedger({ ledger: plan.ledger, pending: plan.pending, gapCents: await pendingGap(target, plan, store), today: todayISO(now) });
  await store.saveStatus(target.bankAccountId, { syncedAt: now, balance: plan.balance, available: plan.available, pending: plan.pending, ledger, error: null });
  return { ...countDecisions(plan.decisions), merged: plan.merges.length, from: plan.from, fetched: plan.fetched, balances: plan.balances, balanceTypes: plan.balanceTypes, pending: plan.pending.length };
}

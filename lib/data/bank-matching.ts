import "server-only";
import { cache } from "react";
import { virtualCandidates } from "../banking/reconcile/expectations";
import { buildProposals, type ProposalOption } from "../banking/reconcile/proposals";
import type { LooseRow } from "../banking/reconcile/rematch";
import { RULE_WINDOW_DAYS } from "../banking/reconcile/score";
import type { Candidate } from "../banking/reconcile/types";
import { matchContext, type SyncTarget } from "../banking/sync/run";
import { addDays, todayISO } from "../domain/dates";
import type { ISODate } from "../domain/types";
import { createClient } from "../supabase/server";
import { loadAgenda } from "./agenda";
import { AUTO_MATCH_DAYS, MATCH_AHEAD_DAYS, MATCH_WINDOW_DAYS } from "./bank-matching-config";
import { createPreviewSyncStore } from "./bank-sync-store";
import { getContext } from "./context";
import { listAccounts } from "./queries";
import { fetchBankFedAccounts } from "./sync";


export type MatchBankRow = { id: string; ref: string; bookedOn: ISODate; amountCents: number; description: string; categoryId: string | null };
/**
 * What a bank movement can stand for: a rule movement waiting for the bank (`planned`), a deadline,
 * an estimate or a contribution not recorded yet, or a movement entered by hand (`manual`).
 */
export type ExpectationKind = "planned" | "due" | "estimate" | "contribution" | "manual";
export type MatchExpectation = {
  id: string;
  bookedOn: ISODate;
  amountCents: number;
  description: string;
  virtual: boolean;
  kind: ExpectationKind;
  /** Other account of a transfer, by name. */
  counterpartName: string | null;
};
export type MatchProposal = { rowId: string; options: ProposalOption[] };
export type AccountMatching = { accountId: string; accountName: string; rows: MatchBankRow[]; expectations: MatchExpectation[]; proposals: MatchProposal[] };
export type AutoMatch = {
  accountId: string;
  accountName: string;
  ref: string;
  matchedAt: string;
  bookedOn: ISODate;
  description: string;
  amountCents: number;
  items: { id: string; description: string; amountCents: number }[];
};

type Client = Awaited<ReturnType<typeof createClient>>;

async function looseRows(supabase: Client, accountId: string, from: ISODate): Promise<{ loose: LooseRow[]; rows: MatchBankRow[] }> {
  const { data, error } = await supabase
    .from("transactions")
    .select("id, bank_ref, booked_on, amount_cents, description, bank_description, bank_counterparty_iban, category_id")
    .eq("account_id", accountId)
    .eq("source", "bank")
    .not("bank_ref", "is", null)
    .is("recurring_rule_id", null)
    .is("contribution_rule_id", null)
    .is("transfer_group_id", null)
    .is("parent_transaction_id", null)
    // Zero-amount card checks pay nothing.
    .neq("amount_cents", 0)
    .gte("booked_on", from)
    .order("booked_on", { ascending: false })
    .limit(300);
  if (error) throw error;
  const rows = data ?? [];
  return {
    loose: rows.map((r) => ({
      id: String(r.id),
      categoryId: r.category_id ?? null,
      movement: { ref: r.bank_ref, bookedOn: r.booked_on, amountCents: Number(r.amount_cents), description: r.bank_description ?? r.description, counterpartyIban: r.bank_counterparty_iban ?? null },
    })),
    rows: rows.map((r) => ({ id: String(r.id), ref: r.bank_ref, bookedOn: r.booked_on, amountCents: Number(r.amount_cents), description: r.description, categoryId: r.category_id ?? null })),
  };
}

function expectationKind(c: Candidate): ExpectationKind {
  if (c.entry) return c.entry.estimate ? "estimate" : c.entry.source === "contribution" ? "contribution" : "due";
  return c.fromRule ? "planned" : "manual";
}

async function accountMatching(supabase: Client, target: SyncTarget, accountName: string, virtuals: Candidate[], today: ISODate, names: Map<string, string>): Promise<AccountMatching> {
  const store = createPreviewSyncStore(supabase);
  const from = addDays(today, -MATCH_WINDOW_DAYS);
  const [{ loose, rows }, { candidates }, facts, hints] = await Promise.all([
    looseRows(supabase, target.accountId, from),
    store.loadExisting(target.accountId, addDays(from, -RULE_WINDOW_DAYS)),
    store.loadMatchContext!(target),
    store.loadCategoryHints!(target),
  ]);
  const looseIds = new Set(loose.map((l) => l.id));
  const until = addDays(today, MATCH_AHEAD_DAYS);
  const open = [...candidates, ...virtuals].filter((c) => !c.bankRef && !looseIds.has(c.id) && c.bookedOn <= until);
  const proposals = buildProposals(loose, open, matchContext(facts, hints)).map((p) => ({ rowId: p.row.id, options: p.options }));
  const view = (c: Candidate): MatchExpectation => ({
    id: c.id,
    bookedOn: c.bookedOn,
    amountCents: c.amountCents,
    description: c.description,
    virtual: !!c.entry,
    kind: expectationKind(c),
    counterpartName: c.counterpartId ? (names.get(c.counterpartId) ?? null) : null,
  });
  const expectations = open
    .filter((c) => c.fromRule)
    .map(view)
    .sort((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.id.localeCompare(b.id));
  // Proposals may name manual rows (possible duplicates): they are listed with the expectations.
  const listed = new Set(expectations.map((e) => e.id));
  const byId = new Map(open.map((c) => [c.id, c]));
  for (const id of proposals.flatMap((p) => p.options.flatMap((o) => o.ids)))
    if (!listed.has(id) && byId.has(id)) {
      listed.add(id);
      expectations.push(view(byId.get(id)!));
    }
  return { accountId: target.accountId, accountName, rows, expectations, proposals };
}

type OperationRow = { id: string; description: string; amount_cents: number | string; booked_on: string; bank_booked_on: string | null; bank_description: string | null };
const OPERATION_COLUMNS = "id, description, amount_cents, booked_on, bank_booked_on, bank_description";

/** A matched bank operation from its expectation rows: the bank's text and total, the rows inside. */
function operation(accountId: string, accountName: string, ref: string, rows: OperationRow[]): Omit<AutoMatch, "matchedAt"> {
  const first = rows[0];
  return {
    accountId,
    accountName,
    ref,
    bookedOn: (first?.bank_booked_on ?? first?.booked_on) as ISODate,
    description: rows.find((t) => t.bank_description)?.bank_description ?? first?.description ?? "Operazione bancaria",
    amountCents: rows.reduce((s, t) => s + Number(t.amount_cents), 0),
    items: rows.map((t) => ({ id: String(t.id), description: t.description, amountCents: Number(t.amount_cents) })),
  };
}

async function autoMatches(supabase: Client, names: Map<string, string>): Promise<AutoMatch[]> {
  const since = new Date(Date.now() - AUTO_MATCH_DAYS * 86_400_000).toISOString();
  const { data, error } = await supabase.rpc("recent_auto_matches", { p_since: since });
  if (error) throw error;
  const groups = (data ?? []) as { account_id: string; bank_ref: string; matched_at: string; transaction_ids: string[] }[];
  if (!groups.length) return [];
  const ids = groups.flatMap((g) => g.transaction_ids);
  const { data: txns, error: e2 } = await supabase.from("transactions").select(OPERATION_COLUMNS).in("id", ids);
  if (e2) throw e2;
  const byId = new Map(((txns ?? []) as OperationRow[]).map((t) => [String(t.id), t]));
  return groups
    .map((g) => ({
      ...operation(g.account_id, names.get(g.account_id) ?? "Conto", g.bank_ref, g.transaction_ids.map((id) => byId.get(id)).filter((t) => !!t)),
      matchedAt: g.matched_at,
    }))
    .filter((m) => m.items.length > 0)
    .sort((a, b) => b.matchedAt.localeCompare(a.matchedAt));
}

/** A bank operation already matched on a visible account (RLS), to add expectations to it; null when gone. */
export async function loadBankOperation(accountId: string, ref: string): Promise<Omit<AutoMatch, "matchedAt"> | null> {
  const supabase = await createClient();
  // Two plain filters: a bank reference may hold characters PostgREST's or() would misread.
  const query = (column: "bank_ref" | "bank_batch_ref") => supabase.from("transactions").select(OPERATION_COLUMNS).eq("account_id", accountId).neq("source", "bank").eq(column, ref);
  const [single, batch, accounts] = await Promise.all([query("bank_ref"), query("bank_batch_ref"), listAccounts()]);
  if (single.error) throw single.error;
  if (batch.error) throw batch.error;
  const rows = [...(single.data ?? []), ...(batch.data ?? [])] as OperationRow[];
  return rows.length ? operation(accountId, accounts.find((a) => a.id === accountId)?.name ?? "Conto", ref, rows) : null;
}

/** Everything "Da abbinare" shows, for the bank-fed accounts the person sees (RLS). */
export const loadBankMatching = cache(async (): Promise<{ accounts: AccountMatching[]; auto: AutoMatch[]; count: number }> => {
  const ctx = await getContext();
  const today = todayISO();
  const supabase = await createClient();
  const [accounts, fed] = await Promise.all([listAccounts(), fetchBankFedAccounts(supabase, ctx.householdId)]);
  const visible = accounts.filter((a) => fed.has(a.id) && !a.archived);
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  if (!visible.length) return { accounts: [], auto: [], count: 0 };
  const agenda = await loadAgenda();
  const from = addDays(today, -MATCH_WINDOW_DAYS - RULE_WINDOW_DAYS);
  const until = addDays(today, MATCH_AHEAD_DAYS);
  const [perAccount, auto] = await Promise.all([
    Promise.all(
      visible.map((a) => {
        // Only the household and account matter to the read side of the sync.
        const target = { householdId: ctx.householdId, accountId: a.id } as SyncTarget;
        return accountMatching(supabase, target, a.name, virtualCandidates([...agenda.due, ...agenda.estimates], a.id, from, until), today, names);
      }),
    ),
    autoMatches(supabase, names),
  ]);
  return { accounts: perAccount, auto, count: perAccount.reduce((s, a) => s + a.proposals.length, 0) };
});

/** For the navigation: whether a bank link feeds any visible account, and the movements with a proposal. */
export async function matchingStatus(): Promise<{ enabled: boolean; count: number }> {
  const { accounts, count } = await loadBankMatching();
  return { enabled: accounts.length > 0, count };
}

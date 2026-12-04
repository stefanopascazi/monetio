// Virtual expectations of a bank-fed account (#144): `due` rule and contribution occurrences from the
// agenda, and the writer that records one when a bank movement pays it.
import type { Sql, TransactionSql } from "postgres";
import { isVirtualId, virtualCandidates } from "../../../../lib/banking/reconcile/expectations.ts";
import type { Candidate } from "../../../../lib/banking/reconcile/types.ts";
import { mapFlow, contributionSpendingFrom } from "../../../../lib/data/flow-math.ts";
import { mapContribution, mapOverride, mapRule } from "../../../../lib/data/mappers.ts";
import { entryTransaction, paymentRows, type TransactionInsert } from "../../../../lib/data/rows.ts";
import { addDays, monthKey, startOfMonth, todayISO } from "../../../../lib/domain/dates.ts";
import { feeCategoryId } from "../../../../lib/domain/fees.ts";
import { bookedOccurrences, type DueEntry, dueEntries, overrideMap } from "../../../../lib/domain/schedule.ts";
import type { ISODate } from "../../../../lib/domain/types.ts";

type Row = Record<string, unknown>;

/** Days ahead of today a due item may be paid early and still be recognised. */
const AHEAD_DAYS = 5;

async function rows(query: PromiseLike<readonly unknown[]>): Promise<Row[]> {
  const [first] = (await query) as readonly { rows: Row[] | null }[];
  return first?.rows ?? [];
}

/** Due rule and contribution occurrences touching the account, not recorded yet, dated from `from`. */
export async function loadVirtualCandidates(sql: Sql, householdId: string, accountId: string, from: ISODate, now = new Date()): Promise<Candidate[]> {
  const today = todayISO(now);
  const since = addDays(from, -40);
  const [rules, contributions, occurrences, flows, overrides] = await Promise.all([
    rows(sql`select json_agg(r) as rows from recurring_rules r
             where household_id = ${householdId} and active and schedule = 'due' and (account_id = ${accountId} or counterpart_account_id = ${accountId})`),
    rows(sql`select json_agg(c) as rows from contribution_rules c
             where household_id = ${householdId} and active and (from_account_id = ${accountId} or to_account_id = ${accountId})`),
    rows(sql`select json_agg(t) as rows from (select recurring_rule_id, contribution_rule_id, occurrence_date from transactions
             where household_id = ${householdId} and occurrence_date >= ${since}
               and (recurring_rule_id is not null or contribution_rule_id is not null)) t`),
    rows(sql`select json_agg(f) as rows from monthly_flows f where household_id = ${householdId} and month >= ${startOfMonth(monthKey(addDays(since, -31)))}`),
    rows(sql`select json_agg(o) as rows from (select rule_id, period, amount_cents, due_date, note from rule_occurrence_overrides where household_id = ${householdId}) o`),
  ]);
  if (!rules.length && !contributions.length) return [];
  const mappedRules = rules.map(mapRule);
  const booked = bookedOccurrences(
    occurrences.map((o) => ({
      recurringRuleId: (o.recurring_rule_id as string | null) ?? null,
      contributionRuleId: (o.contribution_rule_id as string | null) ?? null,
      occurrenceDate: (o.occurrence_date as ISODate | null) ?? null,
    })),
    mappedRules,
  );
  const lookbackDays = Math.max(0, Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000));
  const entries = dueEntries(mappedRules, contributions.map(mapContribution), booked, today, contributionSpendingFrom(flows.map(mapFlow)), {
    lookbackDays,
    horizonDays: AHEAD_DAYS,
    overrides: overrideMap(overrides.map(mapOverride)),
  });
  return virtualCandidates(entries, accountId, from, addDays(today, AHEAD_DAYS));
}

/**
 * Records the virtual entries among `ids` (both legs of a transfer, the fee of a bonifico) and returns
 * the ids with each virtual one replaced by its row on the synced account; null when an occurrence
 * was recorded meanwhile (the reconciliation is then skipped and the movement handled next sync).
 */
export async function recordVirtuals(
  tx: TransactionSql,
  target: { householdId: string; accountId: string },
  ids: string[],
  virtuals: Record<string, DueEntry>,
  bankFed: ReadonlySet<string>,
  batch: string | null = null,
): Promise<string[] | null> {
  if (!ids.some(isVirtualId)) return ids;
  let feeCategory: string | null | undefined;
  const out: string[] = [];
  for (const id of ids) {
    if (!isVirtualId(id)) {
      out.push(id);
      continue;
    }
    const entry = virtuals[id];
    if (!entry) return null;
    const occurrenceCol = entry.source === "rule" ? "recurring_rule_id" : "contribution_rule_id";
    const [taken] = await tx`select 1 from transactions where ${tx(occurrenceCol)} = ${entry.ruleId} and occurrence_date = ${entry.occurrenceDate} limit 1`;
    if (taken) return null;
    if (entry.feeCents && feeCategory === undefined) {
      const cats = await tx`select id, name, kind from categories where household_id = ${target.householdId} and archived_at is null order by name`;
      feeCategory = feeCategoryId(cats.map((c) => ({ id: String(c.id), name: String(c.name), kind: c.kind })));
    }
    const built = paymentRows(entryTransaction(entry, { householdId: target.householdId, userId: null }), entry.feeCents, {
      feeCategoryId: feeCategory ?? null,
      newId: () => crypto.randomUUID(),
    });
    // Every row gets an explicit id so the synced leg can be found; bank-fed legs wait for their bank.
    // Tagged with the sync batch: undoing the sync deletes the recorded occurrence again.
    const withIds: TransactionInsert[] = built.map((r) => ({ id: crypto.randomUUID(), ...r, status: bankFed.has(String(r.account_id)) ? "planned" : "booked", bank_sync_batch_id: batch }));
    await tx`insert into transactions ${tx(withIds)}`;
    const ours = withIds.find((r) => r.account_id === target.accountId && r.parent_transaction_id == null);
    if (!ours) return null;
    out.push(String(ours.id));
  }
  return out;
}

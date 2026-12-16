import type { Sql } from "postgres";
import { parseLedger } from "../../../../lib/banking/sync/execution.ts";
import { normalizeIban } from "../../../../lib/banking/identifiers.ts";
import { isVirtualId } from "../../../../lib/banking/reconcile/expectations.ts";
import { loadVirtualCandidates, recordVirtuals } from "./expectations.ts";
import { addDays, todayISO } from "../../../../lib/domain/dates.ts";
import { GENERIC_BANK_DESCRIPTION } from "../../../../lib/import/matches.ts";
import type { Decision } from "../../../../lib/banking/sync/match.ts";
import type { Merge } from "../../../../lib/banking/reconcile/rematch.ts";
import { PROFILE_MONTHS, ruleRef } from "../../../../lib/banking/reconcile/profiles.ts";
import { rejectionKey } from "../../../../lib/banking/reconcile/types.ts";
import type { SyncStore, SyncTarget } from "../../../../lib/banking/sync/run.ts";
import { mapCategory } from "../../../../lib/data/mappers.ts";
import type { ISODate } from "../../../../lib/domain/types.ts";

/** `syncSlots`: daily slots the bank allows (null = all), learned from its read limit (#112). */
export type BankSyncTarget = SyncTarget & { appId: string; privateKeySealed: string; syncSlots: number | null };

export interface BankSyncStore extends SyncStore {
  /** Active consents past their end become "expired"; returns how many. */
  expireConnections(now: Date): Promise<number>;
  /** Linked bank accounts of active consents whose owner still has an app and confirmed the preview. */
  listTargets(): Promise<BankSyncTarget[]>;
  /** Stores how many daily slots the bank allows and clears the read-limit error. */
  limitSyncSlots(bankAccountId: string, slots: number): Promise<void>;
}

const iso = (d: Date | string) => (typeof d === "string" ? d : d.toISOString()).slice(0, 10) as ISODate;

export function createPostgresBankSyncStore(sql: Sql): BankSyncStore {
  return {
    async expireConnections(now) {
      const rows = await sql`update bank_connections set status = 'expired' where status = 'active' and valid_until <= ${now} returning id`;
      return rows.length;
    },

    async listTargets() {
      const rows = await sql`
        select ba.id as bank_account_id, ba.uid, c.user_id, c.household_id, ba.account_id, a.opening_date, ba.sync_from,
               ba.last_synced_at, c.created_at as connection_created_at, cr.app_id, cr.private_key_sealed, ba.sync_slots, ba.pending_ledger
        from bank_accounts ba
        join bank_connections c on c.id = ba.connection_id
        join accounts a on a.id = ba.account_id and a.household_id = c.household_id
        join bank_credentials cr on cr.user_id = c.user_id
        where c.status = 'active' and c.valid_until > now() and a.archived_at is null and ba.sync_confirmed_at is not null
        order by c.user_id, ba.id`;
      return rows.map((r) => ({
        bankAccountId: r.bank_account_id,
        uid: r.uid,
        userId: r.user_id,
        householdId: r.household_id,
        accountId: r.account_id,
        openingDate: iso(r.opening_date),
        syncFrom: r.sync_from ? iso(r.sync_from) : null,
        lastSyncedAt: r.last_synced_at ? new Date(r.last_synced_at) : null,
        connectionCreatedAt: new Date(r.connection_created_at),
        appId: r.app_id,
        privateKeySealed: r.private_key_sealed,
        syncSlots: r.sync_slots == null ? null : Number(r.sync_slots),
        pendingLedger: parseLedger(r.pending_ledger),
      }));
    },

    async limitSyncSlots(bankAccountId, slots) {
      await sql`update bank_accounts set sync_slots = ${slots}, last_error = null where id = ${bankAccountId}`;
    },

    async loadExisting(accountId, from) {
      const [txns, reviews, fees] = await Promise.all([
        sql`
          select t.id, t.booked_on, t.amount_cents, t.description, coalesce(t.bank_ref, t.bank_batch_ref) as bank_ref, t.counterpart_account_id,
                 (t.recurring_rule_id is not null or t.contribution_rule_id is not null) as from_rule, t.category_id,
                 t.recurring_rule_id, t.contribution_rule_id,
                 case when t.contribution_rule_id is not null then 'contribution' else r.schedule::text end as schedule
          from transactions t
          left join recurring_rules r on r.id = t.recurring_rule_id
          where t.account_id = ${accountId} and t.booked_on >= ${from} and t.parent_transaction_id is null`,
        // Refs of bank movements moved to the trash (#106) count as known: never imported again.
        sql`select bank_ref from bank_sync_reviews where account_id = ${accountId}
            union all select bank_ref from bank_ref_tombstones where account_id = ${accountId}`,
        // Fee rows of payments (#160), paired with the bank's fee movements after matching.
        sql`
          select id, parent_transaction_id, booked_on, amount_cents, coalesce(bank_ref, bank_batch_ref) as bank_ref
          from transactions
          where account_id = ${accountId} and booked_on >= ${from} and parent_transaction_id is not null`,
      ]);
      const target = await sql`select household_id from accounts where id = ${accountId}`;
      const virtual = target.length ? await loadVirtualCandidates(sql, target[0].household_id, accountId, from) : [];
      return {
        candidates: [
          ...txns.map((t) => ({
          id: t.id,
          bookedOn: iso(t.booked_on),
          amountCents: Number(t.amount_cents),
          description: t.description,
          fromRule: t.from_rule,
          bankRef: t.bank_ref,
          counterpartId: t.counterpart_account_id,
          schedule: t.schedule ?? null,
          categoryId: t.category_id,
          ruleRef: ruleRef(t.recurring_rule_id, t.contribution_rule_id),
          })),
          ...virtual,
        ],
        reviewRefs: reviews.map((r) => r.bank_ref),
        fees: fees.map((f) => ({ id: f.id, parentId: f.parent_transaction_id, bookedOn: iso(f.booked_on), amountCents: Number(f.amount_cents), bankRef: f.bank_ref })),
      };
    },

    async loadMatchContext(target) {
      const [ibans, names, own, rejected, history] = await Promise.all([
        sql`select id, iban from accounts where household_id = ${target.householdId} and id <> ${target.accountId} and iban is not null`,
        sql`select display_name from household_members where household_id = ${target.householdId}`,
        sql`select iban from accounts where id = ${target.accountId}`,
        sql`select bank_ref, expectation from bank_match_rejections where account_id = ${target.accountId}`,
        sql`select recurring_rule_id, contribution_rule_id, amount_cents, coalesce(bank_booked_on, booked_on) as bank_on, occurrence_date, bank_description, bank_counterparty_iban
            from transactions
            where account_id = ${target.accountId} and (recurring_rule_id is not null or contribution_rule_id is not null)
              and (bank_ref is not null or bank_batch_ref is not null) and booked_on >= ${addDays(todayISO(), -PROFILE_MONTHS * 31)}
            order by booked_on desc limit 2000`,
      ]);
      return {
        ibans: ibans.map((r) => [normalizeIban(r.iban), r.id] as [string, string]),
        names: names.map((r) => r.display_name),
        ownIban: own[0]?.iban ? normalizeIban(own[0].iban) : null,
        rejected: rejected.map((r) => rejectionKey(r.bank_ref, r.expectation)),
        history: history.map((h) => ({
          ruleRef: ruleRef(h.recurring_rule_id, h.contribution_rule_id)!,
          amountCents: Number(h.amount_cents),
          bankOn: iso(h.bank_on),
          occurrenceOn: h.occurrence_date ? iso(h.occurrence_date) : null,
          bankDescription: h.bank_description ?? null,
          counterpartyIban: h.bank_counterparty_iban ?? null,
        })),
      };
    },

    async loadLooseRows(accountId, from) {
      const rows = await sql`
        select id, bank_ref, booked_on, amount_cents, coalesce(bank_description, description) as text, bank_counterparty_iban, category_id
        from transactions
        where account_id = ${accountId} and source = 'bank' and bank_ref is not null and booked_on >= ${from}
          and recurring_rule_id is null and contribution_rule_id is null and transfer_group_id is null and parent_transaction_id is null`;
      // Items an older sync left in "Da rivedere" are re-evaluated too.
      const reviews = await sql`
        select id, bank_ref, booked_on, amount_cents, description from bank_sync_reviews
        where account_id = ${accountId} and resolved_at is null and booked_on >= ${from}`;
      return [
        ...rows.map((r) => ({
          id: r.id,
          source: "row" as const,
          movement: { ref: r.bank_ref, bookedOn: iso(r.booked_on), amountCents: Number(r.amount_cents), description: r.text, counterpartyIban: r.bank_counterparty_iban ?? null },
          categoryId: r.category_id ?? null,
        })),
        ...reviews.map((r) => ({
          id: r.id,
          source: "review" as const,
          movement: { ref: r.bank_ref, bookedOn: iso(r.booked_on), amountCents: Number(r.amount_cents), description: r.description, counterpartyIban: null },
          categoryId: null,
        })),
      ];
    },

    async loadPairRows(target, from) {
      const rows = await sql`
        select id, account_id, coalesce(bank_booked_on, booked_on) as on, amount_cents, coalesce(bank_description, description) as text, bank_counterparty_iban
        from transactions
        where household_id = ${target.householdId} and account_id <> ${target.accountId}
          and account_id in (select bank_fed_account_ids(${target.householdId}))
          and source = 'bank' and kind in ('income', 'expense') and transfer_group_id is null and parent_transaction_id is null
          and booked_on >= ${from}`;
      return rows.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        bookedOn: iso(r.on),
        amountCents: Number(r.amount_cents),
        text: r.text,
        iban: r.bank_counterparty_iban ?? null,
      }));
    },

    async loadCategoryHints(target) {
      // Matches the users chose for this account (#91).
      const [matches, categories] = await Promise.all([
        sql`select description_key, direction, category_id from account_category_matches where account_id = ${target.accountId}`,
        sql`select * from categories where household_id = ${target.householdId}`,
      ]);
      return {
        matches: matches.map((r) => ({ key: r.description_key, direction: Number(r.direction) as 1 | -1, categoryId: r.category_id })),
        categories: categories.map(mapCategory),
      };
    },

    async loadInferenceHistory(accountId, amounts, from) {
      // Evidence set by people only: no rule bookings, no other inferred or detail-less movement.
      const rows = await sql`
        select booked_on, amount_cents, description, category_id
        from transactions
        where account_id = ${accountId} and booked_on >= ${from} and amount_cents in ${sql(amounts)}
          and parent_transaction_id is null and kind in ('income', 'expense') and category_id is not null
          and recurring_rule_id is null and contribution_rule_id is null and inferred_from is null
          and description <> ${GENERIC_BANK_DESCRIPTION}`;
      return rows.map((r) => ({ bookedOn: iso(r.booked_on), amountCents: Number(r.amount_cents), description: r.description, categoryId: r.category_id }));
    },

    async apply(target: SyncTarget, decisions: Decision[], virtuals = {}, merges: Merge[] = []) {
      // All decisions of one account land together or not at all, recorded as one undoable batch (#88).
      await sql.begin(async (tx) => {
        const [{ id: batch }] = await tx`select open_bank_sync_batch(${target.bankAccountId}, 'worker') as id`;
        const counts = { inserted: 0, reconciled: 0, review: 0 };
        const needsFed = [...decisions.filter((d) => d.type === "reconcile"), ...merges].some((d) => d.transactionIds.some(isVirtualId));
        const bankFed = new Set<string>(needsFed ? (await tx`select bank_fed_account_ids(${target.householdId}) as id`).map((r) => String(r.id)) : []);
        for (const d of decisions) {
          const m = d.movement;
          if (d.type === "insert" && d.pairWith) {
            // Other leg of a transfer between own bank-fed accounts: both rows become one transfer.
            const group = crypto.randomUUID();
            const rows = await tx`
              insert into transactions (household_id, account_id, counterpart_account_id, kind, status, source, amount_cents, booked_on, bank_booked_on, description, bank_ref,
                                        bank_sync_batch_id, transfer_group_id, bank_description, bank_counterparty_iban)
              values (${target.householdId}, ${target.accountId}, ${d.pairWith.accountId}, 'transfer', 'booked', 'bank', ${m.amountCents}, ${d.executedOn ?? m.bookedOn}, ${m.bookedOn},
                      ${d.inferred?.description ?? m.description}, ${m.ref}, ${batch}, ${group}, ${m.description.slice(0, 300)}, ${m.counterpartyIban})
              on conflict (account_id, bank_ref) where bank_ref is not null do nothing
              returning id`;
            if (rows.length) {
              await tx`update transactions set kind = 'transfer', counterpart_account_id = ${target.accountId}, transfer_group_id = ${group}, category_id = null, updated_at = now()
                       where id = ${d.pairWith.transactionId} and transfer_group_id is null`;
            }
            counts.inserted += rows.length;
          } else if (d.type === "insert") {
            const rows = await tx`
              insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, bank_booked_on, description, bank_ref, category_id, bank_sync_batch_id, inferred_from,
                                        bank_description, bank_counterparty_iban)
              values (${target.householdId}, ${target.accountId}, ${m.amountCents >= 0 ? "income" : "expense"}, 'booked', 'bank',
                      ${m.amountCents}, ${d.executedOn ?? m.bookedOn}, ${m.bookedOn}, ${d.inferred?.description ?? m.description}, ${m.ref}, ${d.categoryId ?? null}, ${batch},
                      ${d.inferred?.count ?? null}, ${m.description.slice(0, 300)}, ${m.counterpartyIban})
              on conflict (account_id, bank_ref) where bank_ref is not null do nothing
              returning id`;
            counts.inserted += rows.length;
          } else if (d.type === "reconcile") {
            // Virtual due/contribution occurrences are recorded first, then reconciled like any row.
            const ids = await recordVirtuals(tx, target, d.transactionIds, virtuals, bankFed, batch);
            if (!ids) continue;
            // Shared with confirm_bank_sync: planned rows become booked, batches share the reference.
            const [{ n }] = await tx`select reconcile_bank_rows(${target.accountId}, ${ids}::uuid[], ${m.ref}, ${m.bookedOn}, ${batch},
                                                         ${m.amountCents}, ${m.description}, ${m.counterpartyIban}) as n`;
            if (Number(n) > 0) counts.reconciled++;
          } else if (d.type === "review") {
            const rows = await tx`
              insert into bank_sync_reviews (household_id, account_id, bank_ref, booked_on, amount_cents, description, reason, candidate_transaction_id, batch_id)
              values (${target.householdId}, ${target.accountId}, ${m.ref}, ${m.bookedOn}, ${m.amountCents}, ${m.description}, ${d.reason}, ${d.candidateId && !isVirtualId(d.candidateId) ? d.candidateId : null}, ${batch})
              on conflict (account_id, bank_ref) do nothing
              returning id`;
            counts.review += rows.length;
          }
        }
        // Stored bank rows merged into the expectations they pay (#144): undone with this batch.
        for (const mg of merges) {
          const ids = await recordVirtuals(tx, target, mg.transactionIds, virtuals, bankFed, batch);
          if (!ids) continue;
          const [{ n }] =
            mg.source === "review"
              ? await tx`select settle_bank_review(${mg.rowId}, ${ids}::uuid[], ${batch}) as n`
              : await tx`select merge_bank_row(${target.accountId}, ${mg.rowId}, ${ids}::uuid[], ${batch}) as n`;
          if (Number(n) > 0) counts.reconciled++;
        }
        await tx`select close_bank_sync_batch(${batch}, ${counts.inserted}, ${counts.reconciled}, ${counts.review})`;
      });
    },

    async loadBookedBalance(accountId) {
      const [row] = await sql`select balance_cents from account_balances where account_id = ${accountId}`;
      return Number(row?.balance_cents ?? 0);
    },

    async saveStatus(bankAccountId, { syncedAt, balance, available, pending, ledger, error }) {
      if (error) {
        await sql`update bank_accounts set last_error = ${error.slice(0, 300)} where id = ${bankAccountId}`;
        return;
      }
      await sql`
        update bank_accounts set last_synced_at = ${syncedAt}, last_error = null,
          bank_balance_cents = ${balance?.cents ?? null}, bank_balance_on = ${balance?.date ?? null},
          bank_available_cents = ${available?.cents ?? null},
          pending_movements = ${pending ? sql.json(pending) : null},
          pending_ledger = ${ledger ? sql.json(ledger) : null}
        where id = ${bankAccountId}`;
    },
  };
}

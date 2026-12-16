import "server-only";
import { normalizeIban } from "../banking/identifiers";
import { PROFILE_MONTHS, ruleRef } from "../banking/reconcile/profiles";
import { rejectionKey } from "../banking/reconcile/types";
import { addDays, todayISO } from "../domain/dates";
import type { CategoryHints } from "../banking/sync/categories";
import type { SyncStore } from "../banking/sync/run";
import type { ISODate } from "../domain/types";
import { createClient } from "../supabase/server";
import { listAccountMatches } from "./category-matches";
import { mapCategory } from "./mappers";

type Client = Awaited<ReturnType<typeof createClient>>;

/** PostgREST caps each response (1000 rows on Supabase): read in pages up to `limit`. */
async function readPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, limit = 20_000): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let from = 0; from < limit; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return out;
}

/**
 * Read side of the sync, as the signed-in person (RLS): what the preview needs to decide.
 * Planned movements count too: on a bank-fed account rule movements wait for the bank.
 */
/** Schedule of the embedded rule (PostgREST may return the to-one embed as object or array). */
function ruleSchedule(rule: unknown): "auto" | "due" | "estimate" | null {
  const r = (Array.isArray(rule) ? rule[0] : rule) as { schedule?: string } | null | undefined;
  return r?.schedule === "auto" || r?.schedule === "due" || r?.schedule === "estimate" ? r.schedule : null;
}

export function createPreviewSyncStore(supabase: Client): Pick<SyncStore, "loadExisting" | "loadCategoryHints" | "loadMatchContext"> {
  return {
    async loadExisting(accountId: string, from: ISODate) {
      const [txns, reviews, tombstones, fees] = await Promise.all([
        readPages((a, b) =>
          supabase
            .from("transactions")
            .select("id, booked_on, amount_cents, description, bank_ref, bank_batch_ref, counterpart_account_id, recurring_rule_id, contribution_rule_id, category_id, rule:recurring_rules(schedule)")
            .eq("account_id", accountId)
            .gte("booked_on", from)
            .is("parent_transaction_id", null)
            .order("id")
            .range(a, b),
        ),
        readPages((a, b) => supabase.from("bank_sync_reviews").select("bank_ref").eq("account_id", accountId).order("id").range(a, b)),
        // Bank movements moved to the trash (#106) are never imported again.
        readPages((a, b) => supabase.from("bank_ref_tombstones").select("bank_ref").eq("account_id", accountId).order("bank_ref").range(a, b)),
        // Fee rows of payments (#160), paired with the bank's fee movements after matching.
        readPages((a, b) =>
          supabase
            .from("transactions")
            .select("id, parent_transaction_id, booked_on, amount_cents, bank_ref, bank_batch_ref")
            .eq("account_id", accountId)
            .gte("booked_on", from)
            .not("parent_transaction_id", "is", null)
            .order("id")
            .range(a, b),
        ),
      ]);
      return {
        candidates: txns.map((t) => ({
          id: t.id,
          bookedOn: t.booked_on as ISODate,
          amountCents: Number(t.amount_cents),
          description: t.description,
          fromRule: t.recurring_rule_id != null || t.contribution_rule_id != null,
          bankRef: t.bank_ref ?? t.bank_batch_ref,
          counterpartId: t.counterpart_account_id,
          schedule: t.contribution_rule_id ? ("contribution" as const) : (ruleSchedule(t.rule) ?? null),
          categoryId: t.category_id,
          ruleRef: ruleRef(t.recurring_rule_id, t.contribution_rule_id),
        })),
        reviewRefs: [...reviews, ...tombstones].map((r) => r.bank_ref),
        fees: fees.map((f) => ({
          id: f.id,
          parentId: f.parent_transaction_id as string,
          bookedOn: f.booked_on as ISODate,
          amountCents: Number(f.amount_cents),
          bankRef: f.bank_ref ?? f.bank_batch_ref,
        })),
      };
    },

    async loadMatchContext(target) {
      const [accounts, members, rejected, history] = await Promise.all([
        supabase.from("accounts").select("id, iban").eq("household_id", target.householdId).neq("id", target.accountId).not("iban", "is", null),
        supabase.from("household_members").select("display_name").eq("household_id", target.householdId),
        supabase.from("bank_match_rejections").select("bank_ref, expectation").eq("account_id", target.accountId).limit(5000),
        supabase
          .from("transactions")
          .select("recurring_rule_id, contribution_rule_id, amount_cents, booked_on, bank_booked_on, occurrence_date, bank_description, bank_counterparty_iban, bank_ref, bank_batch_ref")
          .eq("account_id", target.accountId)
          .or("recurring_rule_id.not.is.null,contribution_rule_id.not.is.null")
          .or("bank_ref.not.is.null,bank_batch_ref.not.is.null")
          .gte("booked_on", addDays(todayISO(), -PROFILE_MONTHS * 31))
          .order("booked_on", { ascending: false })
          .limit(2000),
      ]);
      if (accounts.error) throw accounts.error;
      if (members.error) throw members.error;
      if (rejected.error) throw rejected.error;
      if (history.error) throw history.error;
      return {
        ibans: (accounts.data ?? []).map((a) => [normalizeIban(a.iban as string), a.id] as [string, string]),
        names: (members.data ?? []).map((m) => m.display_name),
        rejected: (rejected.data ?? []).map((r) => rejectionKey(r.bank_ref, r.expectation)),
        history: (history.data ?? []).map((h) => ({
          ruleRef: ruleRef(h.recurring_rule_id, h.contribution_rule_id)!,
          amountCents: Number(h.amount_cents),
          bankOn: (h.bank_booked_on ?? h.booked_on) as ISODate,
          occurrenceOn: (h.occurrence_date ?? null) as ISODate | null,
          bankDescription: h.bank_description ?? null,
          counterpartyIban: h.bank_counterparty_iban ?? null,
        })),
      };
    },

    async loadCategoryHints(target): Promise<CategoryHints> {
      const [matches, categories] = await Promise.all([
        listAccountMatches(supabase, target.accountId),
        supabase.from("categories").select("*").eq("household_id", target.householdId),
      ]);
      if (categories.error) throw categories.error;
      return { matches, categories: (categories.data ?? []).map(mapCategory) };
    },
  };
}

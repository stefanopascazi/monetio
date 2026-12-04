import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BankRowOption } from "../banking/reconcile/manual";
import type { ISODate } from "../domain/types";

/** Plain bank rows (no rule, no transfer) of some accounts in a date range, as the signed-in person (RLS). */
export async function loadBankRowOptions(supabase: SupabaseClient, accountIds: string[], from: ISODate, to: ISODate): Promise<BankRowOption[]> {
  if (!accountIds.length) return [];
  const { data, error } = await supabase
    .from("transactions")
    .select("id, account_id, booked_on, amount_cents, description, category_id")
    .in("account_id", accountIds)
    .eq("source", "bank")
    .not("bank_ref", "is", null)
    .is("recurring_rule_id", null)
    .is("contribution_rule_id", null)
    .is("transfer_group_id", null)
    .is("parent_transaction_id", null)
    .gte("booked_on", from)
    .lte("booked_on", to)
    .limit(200);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: String(r.id),
    accountId: String(r.account_id),
    bookedOn: r.booked_on as ISODate,
    amountCents: Number(r.amount_cents),
    description: String(r.description),
    categoryId: r.category_id == null ? null : String(r.category_id),
  }));
}

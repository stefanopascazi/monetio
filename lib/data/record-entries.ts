import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isVirtualId, VIRTUAL_PREFIX } from "../banking/reconcile/expectations";
import type { DueEntry } from "../domain/schedule";
import { fetchFeeCategoryId } from "./fee-category";
import { entryTransaction, paymentRows, planBankFedRows, type TransactionInsert } from "./rows";

/** `ids` is null when an occurrence is no longer open; `inserted` always lists what was written. */
export type Recorded = { ids: string[] | null; inserted: string[] };

/**
 * Records the agenda occurrences among `ids` (`v:<key>`) so a bank row can be matched to them (#146):
 * every leg gets an id, legs on bank-fed accounts wait as planned. Returns the ids with each virtual one
 * replaced by its row on `accountId`, and the inserted ids (to remove them if the match fails).
 */
export async function recordAgendaEntries(
  supabase: SupabaseClient,
  ids: string[],
  due: DueEntry[],
  who: { householdId: string; userId: string },
  accountId: string,
  bankFed: ReadonlySet<string>,
): Promise<Recorded> {
  const recordedIds: string[] = [];
  const inserted: string[] = [];
  const fail = { ids: null, inserted };
  const byKey = new Map(due.map((e) => [`${VIRTUAL_PREFIX}${e.key}`, e]));
  let feeCategoryId: string | null | undefined;
  for (const id of ids) {
    if (!isVirtualId(id)) {
      recordedIds.push(id);
      continue;
    }
    const entry = byKey.get(id);
    if (!entry) return fail;
    if (entry.feeCents && feeCategoryId === undefined) feeCategoryId = await fetchFeeCategoryId(supabase, who.householdId);
    const rows: TransactionInsert[] = planBankFedRows(
      paymentRows({ ...entryTransaction(entry, who), id: crypto.randomUUID() }, entry.feeCents, { feeCategoryId: feeCategoryId ?? null }),
      bankFed,
    );
    const { error } = await supabase.from("transactions").insert(rows);
    if (error) return fail;
    inserted.push(...rows.map((r) => String(r.id)));
    const ours = rows.find((r) => r.account_id === accountId && r.parent_transaction_id == null);
    if (!ours) return fail;
    recordedIds.push(String(ours.id));
  }
  return { ids: recordedIds, inserted };
}

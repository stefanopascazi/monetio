import "server-only";
import type { TrashItem, TrashKind } from "../domain/trash";
import { createClient } from "../supabase/server";
import { activeHouseholdId } from "./context";

// The payload column is not granted to clients: list the readable ones.
const COLUMNS = "id, kind, label, amount_cents, item_date, account_id, deleted_by, deleted_at";

export function mapTrashItem(r: Record<string, unknown>): TrashItem {
  return {
    id: String(r.id),
    kind: r.kind as TrashKind,
    label: String(r.label),
    amountCents: r.amount_cents == null ? null : Number(r.amount_cents),
    itemDate: r.item_date == null ? null : String(r.item_date),
    accountId: String(r.account_id),
    deletedBy: r.deleted_by == null ? null : String(r.deleted_by),
    deletedAt: String(r.deleted_at),
  };
}

/** Trash of the active household, newest first; RLS keeps items of accounts the user cannot see out. */
export async function listTrash(): Promise<TrashItem[]> {
  const [supabase, hh] = await Promise.all([createClient(), activeHouseholdId()]);
  const { data, error } = await supabase.from("trash_items").select(COLUMNS).eq("household_id", hh).order("deleted_at", { ascending: false }).limit(500);
  if (error) throw error;
  return (data ?? []).map(mapTrashItem);
}

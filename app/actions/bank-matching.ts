"use server";

import { refresh } from "next/cache";
import { isVirtualId } from "@/lib/banking/reconcile/expectations";
import { loadAgenda } from "@/lib/data/agenda";
import { getContext } from "@/lib/data/context";
import { recordAgendaEntries } from "@/lib/data/record-entries";
import { fetchBankFedAccounts } from "@/lib/data/sync";
import { isUUID } from "@/lib/forms/parse";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, dbErrorMessage, failure, success } from "./state";

const MAX_IDS = 20;
const validExpectation = (id: string) => isUUID(id) || (isVirtualId(id) && id.length <= 200);
const validLists = (rows: string[], ids: string[]) =>
  rows.length > 0 && ids.length > 0 && rows.length <= MAX_IDS && ids.length <= MAX_IDS && rows.every(isUUID) && ids.every(validExpectation) && (rows.length === 1 || ids.length === 1);

/**
 * Matches bank rows with expectations (#146): one bank row paying one or more expectations, or several
 * bank rows paying one. Agenda occurrences are recorded first; if the match fails they are removed.
 * `removed`: expectations a proposal offered and the person took out: never proposed again for this row.
 */
export async function matchBankMovements(rowIds: string[], expectationIds: string[], removed: string[] = []): Promise<ActionState> {
  if (!validLists(rowIds, expectationIds) || removed.length > MAX_IDS || !removed.every(validExpectation)) return failure("Scegli un movimento della banca e i movimenti previsti, oppure più movimenti della banca e un solo previsto.");
  const ctx = await getContext();
  const supabase = await createClient();
  if (removed.length && rowIds.length === 1) {
    // Learned before the match: once merged, the bank row is gone.
    const { error } = await supabase.rpc("reject_bank_match", { p_row: rowIds[0], p_expectations: removed });
    if (error) return failure(dbErrorMessage(error));
  }
  const { data: bank } = await supabase.from("transactions").select("account_id").eq("id", rowIds[0]).maybeSingle();
  if (!bank) return failure("Il movimento della banca non è più disponibile.");
  const needsAgenda = expectationIds.some(isVirtualId);
  const [agenda, bankFed] = needsAgenda ? await Promise.all([loadAgenda(), fetchBankFedAccounts(supabase, ctx.householdId)]) : [null, new Set<string>()];
  const recorded = await recordAgendaEntries(supabase, expectationIds, agenda ? [...agenda.due, ...agenda.estimates] : [], { householdId: ctx.householdId, userId: ctx.userId }, String(bank.account_id), bankFed);
  const undo = () => (recorded.inserted.length ? supabase.from("transactions").delete().in("id", recorded.inserted) : Promise.resolve());
  if (!recorded.ids) {
    await undo();
    return failure("Una scadenza o una stima è già stata registrata: ricarica la pagina.");
  }
  const { error } = await supabase.rpc("match_bank_rows", { p_rows: rowIds, p_ids: recorded.ids });
  if (error) {
    await undo();
    if (error.code === "P0002") return failure("Uno dei movimenti non è più disponibile: ricarica la pagina.");
    if (error.code === "22023") return failure("La differenza è troppo grande per questo abbinamento.");
    return failure(dbErrorMessage(error));
  }
  refresh();
  return success("Abbinato: fa fede il movimento della banca.");
}

/** "Non è questo": the bank row is never proposed again with these expectations. */
export async function rejectBankMatch(rowId: string, expectationIds: string[]): Promise<ActionState> {
  if (!isUUID(rowId) || !expectationIds.length || expectationIds.length > MAX_IDS || !expectationIds.every(validExpectation)) return failure("Valori non validi.");
  await getContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_bank_match", { p_row: rowId, p_expectations: expectationIds });
  if (error) return failure(error.code === "P0002" ? "Il movimento della banca non è più disponibile." : dbErrorMessage(error));
  refresh();
  return success("Ok, non te lo proporrò più.");
}

/** Undoes an automatic match: the bank movement comes back on its own and the pair is not proposed again. */
export async function undoAutoMatch(accountId: string, ref: string): Promise<ActionState> {
  if (!isUUID(accountId) || !ref || ref.length > 200) return failure("Valori non validi.");
  await getContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("unmatch_bank", { p_account: accountId, p_ref: ref });
  if (error) return failure(error.code === "P0002" ? "Abbinamento non più presente." : dbErrorMessage(error));
  refresh();
  return success("Abbinamento annullato: il movimento della banca è di nuovo da solo.");
}

/** Adds expectations to a bank movement already matched: the largest matched one gives up their share. */
export async function extendBankMatch(accountId: string, ref: string, expectationIds: string[]): Promise<ActionState> {
  if (!isUUID(accountId) || !ref || ref.length > 200 || !expectationIds.length || expectationIds.length > MAX_IDS || !expectationIds.every(validExpectation)) return failure("Valori non validi.");
  const ctx = await getContext();
  const supabase = await createClient();
  const needsAgenda = expectationIds.some(isVirtualId);
  const [agenda, bankFed] = needsAgenda ? await Promise.all([loadAgenda(), fetchBankFedAccounts(supabase, ctx.householdId)]) : [null, new Set<string>()];
  const recorded = await recordAgendaEntries(supabase, expectationIds, agenda ? [...agenda.due, ...agenda.estimates] : [], { householdId: ctx.householdId, userId: ctx.userId }, accountId, bankFed);
  const undo = () => (recorded.inserted.length ? supabase.from("transactions").delete().in("id", recorded.inserted) : Promise.resolve());
  if (!recorded.ids) {
    await undo();
    return failure("Una scadenza o una stima è già stata registrata: ricarica la pagina.");
  }
  const { error } = await supabase.rpc("extend_bank_match", { p_account: accountId, p_ref: ref, p_ids: recorded.ids });
  if (error) {
    await undo();
    if (error.code === "P0002") return failure("L'abbinamento o un movimento atteso non è più disponibile: ricarica la pagina.");
    if (error.code === "22023") return failure("La differenza è troppo grande per questo abbinamento.");
    return failure(dbErrorMessage(error));
  }
  refresh();
  return success("Aggiunto all'abbinamento: fa fede il movimento della banca.");
}

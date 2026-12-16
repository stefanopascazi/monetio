"use server";

import { refresh } from "next/cache";
import { todayISO } from "@/lib/domain/dates";
import { feeSource } from "@/lib/domain/fees";
import { loadAgenda } from "@/lib/data/agenda";
import { getContext } from "@/lib/data/context";
import { fetchFeeCategoryId } from "@/lib/data/fee-category";
import { bookPassedOccurrences } from "@/lib/data/sync";
import { entryTransaction, paymentRows } from "@/lib/data/rows";
import { loadBankRowOptions } from "@/lib/data/bank-row-options";
import { bankRowOptions, optionWindow } from "@/lib/banking/reconcile/manual";
import { parseContributionForm } from "@/lib/forms/contribution";
import { isISODate, isUUID, positiveCents } from "@/lib/forms/parse";
import { feeFromForm } from "@/lib/forms/payment";
import { parseRuleForm } from "@/lib/forms/rule";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, dbErrorMessage, failure, success } from "./state";

function ruleRow(v: ReturnType<typeof parseRuleForm> & { ok: true }) {
  const r = v.value;
  return {
    account_id: r.accountId,
    counterpart_account_id: r.counterpartAccountId,
    category_id: r.categoryId,
    kind: r.kind,
    description: r.description,
    amount_cents: r.amountCents,
    frequency: r.frequency,
    schedule: r.schedule,
    day_of_month: r.dayOfMonth,
    start_date: r.startDate,
    end_date: r.endDate,
    active: r.active,
    payment_method: r.paymentMethod,
    fee_cents: feeSource(r.kind, r.paymentMethod) ? r.feeCents : 0,
    decrement_category_ids: r.decrementCategoryIds,
  };
}

export async function createRule(prev: ActionState, fd: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const parsed = parseRuleForm(fd);
  if (!parsed.ok) return failure("Controlla i campi evidenziati.", parsed.errors);
  const supabase = await createClient();
  const { error } = await supabase.from("recurring_rules").insert({ household_id: ctx.householdId, created_by: ctx.userId, ...ruleRow(parsed) });
  if (error) return failure(dbErrorMessage(error));
  await bookPassedOccurrences(ctx);
  refresh();
  return success("Ricorrenza aggiunta.", prev);
}

export async function updateRule(id: string, prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUUID(id)) return failure("Ricorrenza non trovata.");
  const ctx = await getContext();
  const parsed = parseRuleForm(fd);
  if (!parsed.ok) return failure("Controlla i campi evidenziati.", parsed.errors);
  const supabase = await createClient();
  const { error } = await supabase.from("recurring_rules").update(ruleRow(parsed)).eq("id", id);
  if (error) return failure(dbErrorMessage(error));
  await bookPassedOccurrences(ctx);
  refresh();
  return success("Ricorrenza aggiornata.", prev);
}

export async function deleteRule(id: string): Promise<ActionState> {
  if (!isUUID(id)) return failure("Ricorrenza non trovata.");
  await getContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("trash_rule", { p_id: id });
  if (error) return failure(error.code === "P0002" ? "Ricorrenza non trovata." : dbErrorMessage(error));
  refresh();
  return success("Ricorrenza spostata nel cestino.");
}

function contributionRow(v: ReturnType<typeof parseContributionForm> & { ok: true }) {
  const c = v.value;
  return {
    from_account_id: c.fromAccountId,
    to_account_id: c.toAccountId,
    description: c.description,
    fixed_cents: c.fixedCents,
    share_percent: c.sharePercent,
    category_ids: c.categoryIds,
    day_of_month: c.dayOfMonth,
    estimated_spending_cents: c.estimatedSpendingCents,
    spending_account_id: c.spendingAccountId,
    spending_month_offset: c.spendingMonthOffset,
    rounding_cents: c.roundingCents,
    active: c.active,
  };
}

export async function createContribution(prev: ActionState, fd: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const parsed = parseContributionForm(fd);
  if (!parsed.ok) return failure("Controlla i campi evidenziati.", parsed.errors);
  const supabase = await createClient();
  const { error } = await supabase.from("contribution_rules").insert({ household_id: ctx.householdId, created_by: ctx.userId, start_date: todayISO(), ...contributionRow(parsed) });
  if (error) return failure(dbErrorMessage(error));
  refresh();
  return success("Quota aggiunta.", prev);
}

export async function updateContribution(id: string, prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUUID(id)) return failure("Quota non trovata.");
  await getContext();
  const parsed = parseContributionForm(fd);
  if (!parsed.ok) return failure("Controlla i campi evidenziati.", parsed.errors);
  const supabase = await createClient();
  const { error } = await supabase.from("contribution_rules").update(contributionRow(parsed)).eq("id", id);
  if (error) return failure(dbErrorMessage(error));
  refresh();
  return success("Quota aggiornata.", prev);
}

export async function deleteContribution(id: string): Promise<ActionState> {
  if (!isUUID(id)) return failure("Quota non trovata.");
  await getContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("trash_contribution", { p_id: id });
  if (error) return failure(error.code === "P0002" ? "Quota non trovata." : dbErrorMessage(error));
  refresh();
  return success("Quota spostata nel cestino.");
}

/**
 * Books a deadline (due rule or contribution). The entry is recomputed on the server;
 * the form can only override the actual amount and payment date.
 */
export async function markEntryPaid(key: string, prev: ActionState, fd: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const agenda = await loadAgenda();
  const entry = agenda.due.find((e) => e.key === key);
  if (!entry) return failure("Scadenza non trovata o già registrata.");
  const cents = fd.get("amountCents") ? positiveCents(String(fd.get("amountCents"))) : Math.abs(entry.amountCents);
  const date = String(fd.get("bookedOn") ?? "") || todayISO();
  if (cents === null) return failure("Inserisci un importo maggiore di zero.", { amountCents: "Importo non valido" });
  if (!isISODate(date)) return failure("Inserisci una data valida.", { bookedOn: "Data non valida" });
  // Bonifico/CBill/transfer rules: the fee can be corrected on payment (empty = none).
  const feeCents = entry.source === "rule" && feeSource(entry.kind, entry.paymentMethod) ? (fd.has("feeCents") ? feeFromForm(fd) : entry.feeCents) : 0;
  if (feeCents === undefined) return failure("Controlla i campi evidenziati.", { feeCents: "Le spese devono essere maggiori di zero" });
  const signed = Math.sign(entry.amountCents || -1) * cents;
  const supabase = await createClient();
  // The bank may already have brought this payment: ask once, then link or record as chosen (#144).
  const choice = fd.get("bankRow");
  if (choice === null) {
    const dates = [entry.date, date];
    const window = optionWindow(dates);
    const accounts = [entry.accountId, entry.counterpartAccountId].filter((a): a is string => !!a);
    const options = bankRowOptions(
      { accountId: entry.accountId, counterpartAccountId: entry.counterpartAccountId, amountCents: signed, description: entry.description, categoryId: entry.categoryId, schedule: entry.source === "contribution" ? "contribution" : "due", dates },
      await loadBankRowOptions(supabase, accounts, window.from, window.to),
    );
    if (options.length) return { ok: false, bankMatches: options };
  }
  const bankRow = typeof choice === "string" && isUUID(choice) ? choice : null;
  const feeCategoryId = feeCents ? await fetchFeeCategoryId(supabase, ctx.householdId) : null;
  const payment = { ...entryTransaction(entry, { householdId: ctx.householdId, userId: ctx.userId }, { amountCents: signed, bookedOn: date }), id: crypto.randomUUID() };
  const rows = paymentRows(payment, feeCents, { feeCategoryId });
  const { error } = await supabase.from("transactions").insert(rows);
  if (error) return failure(dbErrorMessage(error));
  if (bankRow) {
    // The bank row's account side of the payment takes the bank movement's data and replaces it.
    const { data: bank } = await supabase.from("transactions").select("account_id").eq("id", bankRow).maybeSingle();
    const leg = rows.find((r) => r.account_id === bank?.account_id && r.parent_transaction_id == null);
    const { error: linkError } = leg ? await supabase.rpc("link_bank_row", { p_row: bankRow, p_transaction: leg.id }) : { error: { code: "P0002" } };
    if (linkError) {
      // Keep the data as it was: no half-linked payment.
      await supabase.from("transactions").delete().eq("id", payment.id);
      return failure(linkError.code === "P0002" ? "Il movimento della banca non è più disponibile." : dbErrorMessage(linkError));
    }
    refresh();
    return success(`${entry.description}: collegato al movimento della banca.`, prev);
  }
  refresh();
  return success(`${entry.description}: registrato.`, prev);
}

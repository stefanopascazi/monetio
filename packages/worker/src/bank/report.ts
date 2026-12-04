// Read-only reconciliation report (#144): replays the engine on what is already in the database.
// Bank movements inserted as new (and those waiting in "Da rivedere") are matched again against the
// open expectations of their account, showing what the engine would do now. Nothing is written.
import type { Sql } from "postgres";
import { matchMovements } from "../../../../lib/banking/reconcile/assign.ts";
import type { Candidate, Decision } from "../../../../lib/banking/reconcile/types.ts";
import type { BankMovement } from "../../../../lib/banking/sync/normalize.ts";
import { matchContext, type SyncTarget } from "../../../../lib/banking/sync/run.ts";
import { addDays } from "../../../../lib/domain/dates.ts";
import type { ISODate } from "../../../../lib/domain/types.ts";
import type { BankSyncStore } from "./store.ts";

const iso = (d: Date | string) => (typeof d === "string" ? d : d.toISOString()).slice(0, 10) as ISODate;
const eur = (cents: number) => (cents / 100).toFixed(2);

/** Bank rows not linked to an expectation, plus unresolved reviews, since `since`. */
async function loadBankMovements(sql: Sql, accountId: string, since: ISODate): Promise<{ movements: BankMovement[]; rowIds: Set<string>; categories: Map<string, string | null> }> {
  const [rows, reviews] = await Promise.all([
    sql`select id, bank_ref, coalesce(bank_booked_on, booked_on) as on, amount_cents, coalesce(bank_description, description) as description, bank_counterparty_iban, category_id
        from transactions where account_id = ${accountId} and source = 'bank' and bank_ref is not null and parent_transaction_id is null
          and booked_on >= ${since}`,
    sql`select bank_ref, booked_on as on, amount_cents, description from bank_sync_reviews where account_id = ${accountId} and resolved_at is null and booked_on >= ${since}`,
  ]);
  const movements: BankMovement[] = [
    ...rows.map((r) => ({ ref: r.bank_ref, bookedOn: iso(r.on), amountCents: Number(r.amount_cents), description: r.description, counterpartyIban: r.bank_counterparty_iban ?? null })),
    ...reviews.map((r) => ({ ref: r.bank_ref, bookedOn: iso(r.on), amountCents: Number(r.amount_cents), description: r.description, counterpartyIban: null })),
  ].sort((a, b) => a.bookedOn.localeCompare(b.bookedOn));
  return { movements, rowIds: new Set(rows.map((r) => String(r.id))), categories: new Map(rows.map((r) => [String(r.bank_ref), r.category_id ?? null])) };
}

function describeDecision(d: Decision, byId: Map<string, Candidate>): string {
  const name = (id: string | null) => (id ? `${byId.get(id)?.description ?? id} ${eur(byId.get(id)?.amountCents ?? 0)} ${byId.get(id)?.bookedOn ?? ""}` : "-");
  const why = "reasons" in d && d.reasons ? ` [${d.reasons.join(", ")}${d.score !== undefined ? ` · ${d.score}` : ""}]` : "";
  if (d.type === "reconcile") return `ABBINA → ${d.transactionIds.map(name).join(" + ")}${why}`;
  if (d.type === "review") return `PROPONI (${d.reason}) → ${name(d.candidateId)}${why}`;
  return d.type === "insert" ? "nuovo (nessuna attesa)" : "già gestito";
}

export async function reconcileReport(sql: Sql, store: BankSyncStore, targets: SyncTarget[], since: ISODate): Promise<string[]> {
  const out: string[] = [];
  for (const t of targets) {
    const [{ name }] = await sql`select name from accounts where id = ${t.accountId}`;
    const { movements, rowIds, categories } = await loadBankMovements(sql, t.accountId, since);
    const existing = await store.loadExisting(t.accountId, addDays(since, -5));
    // The bank rows themselves are the movements, not expectations.
    const candidates = existing.candidates.filter((c) => !rowIds.has(c.id) && !c.bankRef);
    const [hints, facts] = await Promise.all([store.loadCategoryHints?.(t) ?? null, store.loadMatchContext?.(t) ?? null]);
    // As in the sync's re-matching: the row's own category is identity evidence.
    const ctx = matchContext(facts, hints);
    const decisions = matchMovements(movements, candidates, [], { ...ctx, categoryOf: (m) => categories.get(m.ref) ?? ctx.categoryOf?.(m) ?? null });
    const byId = new Map(candidates.map((c) => [c.id, c]));
    out.push(`\n== ${name} (${movements.length} movimenti bancari, ${candidates.length} attese aperte) ==`);
    for (const d of decisions) {
      const m = d.movement;
      out.push(`${m.bookedOn}  ${eur(m.amountCents).padStart(10)}  ${m.description.slice(0, 50).padEnd(50)}  ${describeDecision(d, byId)}`);
    }
    const unmatched = candidates.filter((c) => !decisions.some((d) => (d.type === "reconcile" && d.transactionIds.includes(c.id)) || (d.type === "review" && d.candidateId === c.id)));
    const overdue = unmatched.filter((c) => c.bookedOn <= iso(new Date()));
    if (overdue.length) out.push(`  attese scadute ancora aperte: ${overdue.map((c) => `${c.description} ${eur(c.amountCents)} ${c.bookedOn}`).join("; ")}`);
  }
  return out;
}

// "Da abbinare" RPCs (migration 0053, #146) against a real database, in rolled-back transactions.
// Run on the local stack: npm run test:db. Skipped everywhere else (see localTestDbUrl).
import postgres, { type Sql, type TransactionSql } from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { cleanUrl, sslFor } from "../../../../scripts/db/ssl.ts";
import { localTestDbUrl } from "../../../../supabase/tests/local-db.ts";
import { createPostgresBankSyncStore } from "./store.ts";

const url = localTestDbUrl(process.env);
const sql: Sql | null = url ? postgres(cleanUrl(url), { ssl: sslFor(url), max: 1, onnotice: () => {} }) : null;
afterAll(async () => {
  await sql?.end();
});

class Rollback extends Error {}

type Fixture = { hh: string; acc: string; cat: string; user: string; ba: string; target: Parameters<ReturnType<typeof createPostgresBankSyncStore>["apply"]>[0] };

/** Household with a bank-fed account and its member signed in, always rolled back. */
async function withBankAccount(fn: (tx: TransactionSql, f: Fixture) => Promise<void>) {
  await sql!
    .begin(async (tx) => {
      const [{ id: hh }] = await tx<{ id: string }[]>`insert into households (name) values ('Test abbinamenti') returning id`;
      const [{ id: acc }] = await tx<{ id: string }[]>`insert into accounts (household_id, name) values (${hh}, 'Conto') returning id`;
      const [{ id: cat }] = await tx<{ id: string }[]>`insert into categories (household_id, name, kind) values (${hh}, 'Stipendio', 'income') returning id`;
      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      await tx`insert into household_members (household_id, user_id, display_name, role) values (${hh}, ${user}, 'Test', 'admin')`;
      const [{ id: conn }] = await tx<{ id: string }[]>`
        insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
        values (${user}, ${hh}, 'Banca', 'IT', 'v1.a.b.c', now() + interval '1 day') returning id`;
      const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, 'u-acc', ${acc}, now()) returning id`;
      const target = { bankAccountId: ba, uid: "u-acc", userId: user, householdId: hh, accountId: acc, openingDate: "2026-01-01" as const, syncFrom: null, lastSyncedAt: null, connectionCreatedAt: new Date() };
      await fn(tx, { hh, acc, cat, user, ba, target });
      throw new Rollback();
    })
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
}

const signIn = (tx: TransactionSql, user: string) => tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user, role: "authenticated" })}, true)`;

async function bankRow(tx: TransactionSql, f: Fixture, ref: string, amount: number, on = "2026-12-03", description = "Bonifico") {
  const [{ id }] = await tx<{ id: string }[]>`
    insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref, bank_description)
    values (${f.hh}, ${f.acc}, ${amount >= 0 ? "income" : "expense"}, 'booked', 'bank', ${amount}, ${on}, ${description}, ${ref}, ${description}) returning id`;
  return id;
}

async function planned(tx: TransactionSql, f: Fixture, amount: number, description: string) {
  const [{ id }] = await tx<{ id: string }[]>`
    insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, category_id)
    values (${f.hh}, ${f.acc}, ${amount >= 0 ? "income" : "expense"}, 'planned', 'rule', ${amount}, '2026-12-03', ${description}, ${f.cat}) returning id`;
  return id;
}

describe.skipIf(!sql)("match_bank_rows (#146)", () => {
  it("merges one bank row into several expectations, the largest taking the difference", async () => {
    await withBankAccount(async (tx, f) => {
      const bank = await bankRow(tx, f, "b-1", -105000);
      const big = await planned(tx, f, -80000, "Quota fissa");
      const small = await planned(tx, f, -23300, "Quota spesa");
      await signIn(tx, f.user);
      await tx`select match_bank_rows(${[bank]}::uuid[], ${[big, small]}::uuid[])`;
      const rows = await tx`select id, amount_cents, bank_batch_ref, status from transactions where household_id = ${f.hh} order by amount_cents`;
      expect(rows.map((r) => [r.id, Number(r.amount_cents), r.bank_batch_ref, r.status])).toEqual([
        [big, -81700, "b-1", "booked"],
        [small, -23300, "b-1", "booked"],
      ]);
    });
  });

  it("settles one expectation with several bank rows, the others keeping their rows", async () => {
    await withBankAccount(async (tx, f) => {
      const first = await bankRow(tx, f, "b-1", 100000, "2026-12-02");
      const second = await bankRow(tx, f, "b-2", 120000, "2026-12-04");
      const salary = await planned(tx, f, 220000, "Stipendio");
      await signIn(tx, f.user);
      await tx`select match_bank_rows(${[second, first]}::uuid[], ${[salary]}::uuid[])`;
      const rows = await tx`select id, amount_cents, bank_ref, category_id from transactions where household_id = ${f.hh} order by amount_cents`;
      expect(rows.map((r) => [r.id, Number(r.amount_cents), r.bank_ref, r.category_id])).toEqual([
        [salary, 100000, "b-1", f.cat],
        [second, 120000, "b-2", f.cat],
      ]);
    });
  });

  it("refuses rows of other households and mixed N:M selections", async () => {
    await withBankAccount(async (tx, f) => {
      const bank = await bankRow(tx, f, "b-1", -100);
      const a = await planned(tx, f, -50, "a");
      const b = await planned(tx, f, -50, "b");
      const other = await bankRow(tx, f, "b-2", -100);
      await signIn(tx, f.user);
      // Savepoints: a failed statement would abort the whole test transaction.
      await expect(tx.savepoint((sp) => sp`select match_bank_rows(${[bank, other]}::uuid[], ${[a, b]}::uuid[])`)).rejects.toThrow("invalid input");
      const [{ id: hh2 }] = await tx<{ id: string }[]>`insert into households (name) values ('Altra famiglia') returning id`;
      const [{ id: acc2 }] = await tx<{ id: string }[]>`insert into accounts (household_id, name) values (${hh2}, 'Altro') returning id`;
      const [{ id: foreign }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref)
        values (${hh2}, ${acc2}, 'expense', 'booked', 'bank', -100, '2026-12-03', 'x', 'f-1') returning id`;
      await expect(tx.savepoint((sp) => sp`select match_bank_rows(${[foreign]}::uuid[], ${[a, b]}::uuid[])`)).rejects.toThrow("bank movement not available");
    });
  });
});

describe.skipIf(!sql)("reject_bank_match (#146)", () => {
  it("remembers the rejected pairs, read back by the sync", async () => {
    await withBankAccount(async (tx, f) => {
      const bank = await bankRow(tx, f, "b-1", -100);
      await signIn(tx, f.user);
      await tx`select reject_bank_match(${bank}, ${["t-1", "v:r:x|2026-12"]}::text[])`;
      await tx`select reject_bank_match(${bank}, ${["t-1"]}::text[])`;
      const facts = await createPostgresBankSyncStore(tx as unknown as Sql).loadMatchContext!(f.target);
      expect(facts.rejected?.sort()).toEqual(["b-1\u0000t-1", "b-1\u0000v:r:x|2026-12"]);
    });
  });
});

describe.skipIf(!sql)("automatic matches undo (#146)", () => {
  it("lists a reconciliation of the sync and undoes it, rebuilding the bank movement", async () => {
    await withBankAccount(async (tx, f) => {
      const exp = await planned(tx, f, -20000, "Risparmi");
      const movement = { ref: "b-r", bookedOn: "2026-12-04" as const, amountCents: -25000, description: "Bonifico Risparmi", counterpartyIban: null };
      await createPostgresBankSyncStore(tx as unknown as Sql).apply(f.target, [{ type: "reconcile", movement, transactionIds: [exp] }]);
      await signIn(tx, f.user);
      // Scoped to the test account: the signed-in test user may see other households on the local stack.
      const listed = await tx`select account_id, bank_ref, transaction_ids from recent_auto_matches(now() - interval '7 days') where account_id = ${f.acc}`;
      expect(listed.map((r) => [r.account_id, r.bank_ref, r.transaction_ids])).toEqual([[f.acc, "b-r", [exp]]]);

      await tx`select unmatch_bank(${f.acc}, 'b-r')`;
      const rows = await tx`select id, source, status, amount_cents, bank_ref, description from transactions where household_id = ${f.hh} order by source`;
      expect(rows.map((r) => [r.source, r.status, Number(r.amount_cents), r.bank_ref, r.description])).toEqual([
        ["rule", "planned", -20000, null, "Risparmi"],
        ["bank", "booked", -25000, "b-r", "Bonifico Risparmi"],
      ]);
      const [rej] = await tx`select bank_ref, expectation from bank_match_rejections where account_id = ${f.acc}`;
      expect([rej.bank_ref, rej.expectation]).toEqual(["b-r", exp]);
      expect(await tx`select 1 from recent_auto_matches(now() - interval '7 days') where account_id = ${f.acc}`).toHaveLength(0);
    });
  });

  it("puts a merged bank row back and returns the recorded due occurrence to the agenda", async () => {
    await withBankAccount(async (tx, f) => {
      const today = new Date().toISOString().slice(0, 10);
      const [{ id: rule }] = await tx<{ id: string }[]>`
        insert into recurring_rules (household_id, account_id, kind, description, amount_cents, schedule, day_of_month, start_date, category_id)
        values (${f.hh}, ${f.acc}, 'income', 'Stipendio', 220000, 'due', ${Number(today.slice(8, 10))}, ${today.slice(0, 8) + "01"}, ${f.cat}) returning id`;
      const row = await bankRow(tx, f, "b-s", 246959, today, "Emolumenti");
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const loose = await store.loadLooseRows!(f.acc, today as never);
      const { candidates } = await store.loadExisting(f.acc, today as never);
      const virtual = candidates.find((c) => c.id.startsWith("v:"))!;
      await store.apply(f.target, [], { [virtual.id]: virtual.entry! }, [{ rowId: row, source: "row", movement: loose[0].movement, transactionIds: [virtual.id] }]);

      await signIn(tx, f.user);
      await tx`select unmatch_bank(${f.acc}, 'b-s')`;
      const rows = await tx`select id, source, bank_ref from transactions where household_id = ${f.hh}`;
      expect(rows.map((r) => [r.id, r.source, r.bank_ref])).toEqual([[row, "bank", "b-s"]]);
      const [rej] = await tx`select expectation from bank_match_rejections where account_id = ${f.acc}`;
      expect(rej.expectation).toBe(virtual.id);
      expect(virtual.id).toBe(`v:r:${rule}|${today.slice(0, 7)}`);
    });
  });
});

describe.skipIf(!sql)("extend_bank_match (#146)", () => {
  it("adds an expectation to a matched movement, the largest giving up its share, and undo restores both", async () => {
    await withBankAccount(async (tx, f) => {
      const estimate = await planned(tx, f, 35000, "Trasferimento");
      const savings = await planned(tx, f, 5000, "Risparmio");
      const movement = { ref: "b-x", bookedOn: "2026-12-04" as const, amountCents: 55000, description: "Ricarica conto", counterpartyIban: null };
      await createPostgresBankSyncStore(tx as unknown as Sql).apply(f.target, [{ type: "reconcile", movement, transactionIds: [estimate] }]);
      await signIn(tx, f.user);
      await tx`select extend_bank_match(${f.acc}, 'b-x', ${[savings]}::uuid[])`;
      const rows = await tx`select id, amount_cents, bank_ref, bank_batch_ref, status from transactions where household_id = ${f.hh} order by amount_cents desc`;
      expect(rows.map((r) => [r.id, Number(r.amount_cents), r.bank_ref, r.bank_batch_ref, r.status])).toEqual([
        [estimate, 50000, null, "b-x", "booked"],
        [savings, 5000, null, "b-x", "booked"],
      ]);
      await expect(tx.savepoint((sp) => sp`select extend_bank_match(${f.acc}, 'b-x', ${[savings]}::uuid[])`)).rejects.toThrow("expectation not available");

      await tx`select unmatch_bank(${f.acc}, 'b-x')`;
      const back = await tx`select source, status, amount_cents, bank_ref from transactions where household_id = ${f.hh} order by amount_cents desc`;
      expect(back.map((r) => [r.source, r.status, Number(r.amount_cents), r.bank_ref])).toEqual([
        ["bank", "booked", 55000, "b-x"],
        ["rule", "planned", 35000, null],
        ["rule", "planned", 5000, null],
      ]);
    });
  });
});

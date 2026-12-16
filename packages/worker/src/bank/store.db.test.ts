// Bank sync store (migration 0048: inferred movements) against a real database, in rolled-back transactions.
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

/** Fresh household with one account and two categories, always rolled back. */
async function withAccount(fn: (tx: TransactionSql, f: { hh: string; acc: string; auto: string; extra: string }) => Promise<void>) {
  await sql!
    .begin(async (tx) => {
      const [{ id: hh }] = await tx<{ id: string }[]>`insert into households (name) values ('Test inferenza') returning id`;
      const [{ id: acc }] = await tx<{ id: string }[]>`insert into accounts (household_id, name) values (${hh}, 'Trade') returning id`;
      const [{ id: auto }] = await tx<{ id: string }[]>`insert into categories (household_id, name, kind) values (${hh}, 'Auto', 'expense') returning id`;
      const [{ id: extra }] = await tx<{ id: string }[]>`insert into categories (household_id, name, kind) values (${hh}, 'Extra', 'expense') returning id`;
      await fn(tx, { hh, acc, auto, extra });
      throw new Rollback();
    })
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
}

describe.skipIf(!sql)("bank sync store execution dates", () => {
  it("reads the booked balance and stores the pending ledger", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      await tx`update accounts set opening_balance_cents = 5223 where id = ${acc}`;
      await tx`insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description)
        values (${hh}, ${acc}, 'income', 'booked', 'manual', 3176, '2026-11-20', 'x'), (${hh}, ${acc}, 'expense', 'planned', 'manual', -999, '2026-11-30', 'y')`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      expect(await store.loadBookedBalance!(acc)).toBe(8399);

      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      const [{ id: conn }] = await tx<{ id: string }[]>`
        insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
        values (${user}, ${hh}, 'Trade Republic', 'DE', 'v1.a.b.c', now() + interval '1 day') returning id`;
      const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id) values (${conn}, ${acc}, ${acc}) returning id`;
      const ledger = { offsetCents: 0, entries: [{ on: "2026-11-27" as const, amountCents: -160 }] };
      await store.saveStatus(ba, { syncedAt: new Date(), balance: null, available: { cents: 8239, date: null }, pending: [], ledger, error: null });
      const [row] = await tx`select pending_ledger from bank_accounts where id = ${ba}`;
      expect(row.pending_ledger).toEqual(ledger);
    });
  });
});

describe.skipIf(!sql)("bank sync store inference history", () => {
  it("returns only categorised movements set by people with the requested amounts", async () => {
    await withAccount(async (tx, { hh, acc, auto, extra }) => {
      const row = (amount: number, description: string, extraFields: Record<string, unknown> = {}) => ({
        household_id: hh,
        account_id: acc,
        kind: "expense",
        status: "booked",
        source: "manual",
        amount_cents: amount,
        booked_on: "2026-11-20",
        description,
        category_id: auto,
        // Multi-row inserts take their columns from the first row: every row lists them all.
        inferred_from: null,
        ...extraFields,
      });
      await tx`insert into transactions ${tx([
        row(-160, "Autostrada"),
        row(-160, "Autostrada", { booked_on: "2025-01-01" }),
        row(-160, "Movimento bancario", { category_id: extra, source: "bank" }),
        row(-160, "Autostrada", { inferred_from: 3, source: "bank" }),
        row(-160, "Senza categoria", { category_id: null }),
        row(-220, "Autostrada"),
      ] as never)}`;
      const history = await createPostgresBankSyncStore(tx as unknown as Sql).loadInferenceHistory!(acc, [-160, -1000], "2025-11-01");
      expect(history).toEqual([{ bookedOn: "2026-11-20", amountCents: -160, description: "Autostrada", categoryId: auto }]);
    });
  });

  it("rejects a non-positive inferred count", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      await expect(
        tx.savepoint((sp) => sp`insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, inferred_from)
          values (${hh}, ${acc}, 'expense', 'booked', 'bank', -160, '2026-11-20', 'x', 0)`),
      ).rejects.toThrow(/check/);
    });
  });
});

describe.skipIf(!sql)("bank sync store reconciliation (#144)", () => {
  /** A bank account linked to `acc` and a joint account without bank. */
  async function linked(tx: TransactionSql, hh: string, acc: string) {
    const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
    const [{ id: conn }] = await tx<{ id: string }[]>`
      insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
      values (${user}, ${hh}, 'Banca', 'IT', 'v1.a.b.c', now() + interval '1 day') returning id`;
    const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, ${acc}, ${acc}, now()) returning id`;
    const [{ id: joint }] = await tx<{ id: string }[]>`insert into accounts (household_id, name) values (${hh}, 'Cointestato') returning id`;
    const target = { bankAccountId: ba, uid: acc, userId: user, householdId: hh, accountId: acc, openingDate: "2026-01-01" as const, syncFrom: null, lastSyncedAt: null, connectionCreatedAt: new Date() };
    return { joint, target };
  }

  it("records a due transfer occurrence paid by the bank and books it with the bank amount", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      const { joint, target } = await linked(tx, hh, acc);
      const today = new Date().toISOString().slice(0, 10);
      await tx`insert into recurring_rules (household_id, account_id, counterpart_account_id, kind, description, amount_cents, schedule, day_of_month, start_date)
        values (${hh}, ${acc}, ${joint}, 'transfer', 'Quota fissa', -80000, 'due', ${Number(today.slice(8, 10))}, ${today.slice(0, 8) + "01"})`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const { candidates } = await store.loadExisting(acc, today as never);
      const virtual = candidates.find((c) => c.id.startsWith("v:"));
      expect(virtual).toMatchObject({ amountCents: -80000, counterpartId: joint, schedule: "due" });

      const movement = { ref: "bank-1", bookedOn: today as never, amountCents: -80000, description: "Bonifico Quota fissa", counterpartyIban: null };
      await store.apply(target, [{ type: "reconcile", movement, transactionIds: [virtual!.id] }], { [virtual!.id]: virtual!.entry! });
      const legs = await tx`select account_id, status, amount_cents, bank_ref, bank_description from transactions where household_id = ${hh} and recurring_rule_id is not null order by amount_cents`;
      expect(legs.map((l) => [l.account_id === acc, l.status, Number(l.amount_cents), l.bank_ref])).toEqual([
        [true, "booked", -80000, "bank-1"],
        [false, "booked", 80000, null],
      ]);
      expect(legs[0].bank_description).toBe("Bonifico Quota fissa");
      // Recorded: no longer a virtual candidate.
      expect((await store.loadExisting(acc, today as never)).candidates.some((c) => c.id.startsWith("v:"))).toBe(false);
    });
  });

  it("gives a single reconciled planned transfer the bank amount on both legs", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      const { joint, target } = await linked(tx, hh, acc);
      const group = crypto.randomUUID();
      const [{ id }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, counterpart_account_id, kind, status, source, amount_cents, booked_on, description, transfer_group_id)
        values (${hh}, ${acc}, ${joint}, 'transfer', 'planned', 'rule', -20000, '2026-12-03', 'Risparmi', ${group}) returning id`;
      await tx`insert into transactions (household_id, account_id, counterpart_account_id, kind, status, source, amount_cents, booked_on, description, transfer_group_id)
        values (${hh}, ${joint}, ${acc}, 'transfer', 'planned', 'rule', 20000, '2026-12-03', 'Risparmi', ${group})`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const movement = { ref: "bank-2", bookedOn: "2026-12-03" as const, amountCents: -25000, description: "Bonifico Risparmi", counterpartyIban: "IT00X" };
      await store.apply(target, [{ type: "reconcile", movement, transactionIds: [id] }]);
      const rows = await tx`select account_id, status, amount_cents, bank_counterparty_iban from transactions where transfer_group_id = ${group} order by amount_cents`;
      expect(rows.map((r) => [Number(r.amount_cents), r.status])).toEqual([
        [-25000, "booked"],
        [25000, "booked"],
      ]);
      expect(rows[0].bank_counterparty_iban).toBe("IT00X");
    });
  });
});

describe.skipIf(!sql)("bank sync store transfer pairing (#144)", () => {
  it("turns a new inflow and the stored outflow of another bank-fed account into one transfer", async () => {
    await withAccount(async (tx, { hh, acc, auto }) => {
      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      const [{ id: conn }] = await tx<{ id: string }[]>`
        insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
        values (${user}, ${hh}, 'Banca', 'IT', 'v1.a.b.c', now() + interval '1 day') returning id`;
      const [{ id: checking }] = await tx<{ id: string }[]>`insert into accounts (household_id, name, iban) values (${hh}, 'Corrente', 'IT60X0542811101000000123456') returning id`;
      const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, 'u-acc', ${acc}, now()) returning id`;
      await tx`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, 'u-chk', ${checking}, now())`;
      const [{ id: out }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref, category_id)
        values (${hh}, ${checking}, 'expense', 'booked', 'bank', -55000, '2026-12-03', 'Bonifico BEN Mario', 'chk-1', ${auto}) returning id`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const target = { bankAccountId: ba, uid: "u-acc", userId: user, householdId: hh, accountId: acc, openingDate: "2026-01-01" as const, syncFrom: null, lastSyncedAt: null, connectionCreatedAt: new Date() };
      const rows = await store.loadPairRows!(target, "2026-12-01");
      expect(rows.map((r) => r.id)).toEqual([out]);

      const movement = { ref: "acc-1", bookedOn: "2026-12-04" as const, amountCents: 55000, description: "Ricarica conto", counterpartyIban: null };
      await store.apply(target, [{ type: "insert", movement, pairWith: { transactionId: out, accountId: checking } }]);
      const legs = await tx`select account_id, kind, counterpart_account_id, transfer_group_id, category_id from transactions where household_id = ${hh} order by amount_cents`;
      expect(legs.map((l) => [l.account_id === checking, l.kind, l.category_id])).toEqual([
        [true, "transfer", null],
        [false, "transfer", null],
      ]);
      expect(legs[0].transfer_group_id).toBe(legs[1].transfer_group_id);
      expect(legs[0].counterpart_account_id).toBe(acc);
    });
  });
});

describe.skipIf(!sql)("bank sync store re-matching (#144)", () => {
  it("merges a stored bank row into a due occurrence and undo brings it back", async () => {
    await withAccount(async (tx, { hh, acc, auto }) => {
      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      const [{ id: conn }] = await tx<{ id: string }[]>`
        insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
        values (${user}, ${hh}, 'Banca', 'IT', 'v1.a.b.c', now() + interval '1 day') returning id`;
      const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, 'u-acc', ${acc}, now()) returning id`;
      const today = new Date().toISOString().slice(0, 10);
      await tx`insert into recurring_rules (household_id, account_id, kind, description, amount_cents, schedule, day_of_month, start_date, category_id)
        values (${hh}, ${acc}, 'income', 'Stipendio', 220000, 'due', ${Number(today.slice(8, 10))}, ${today.slice(0, 8) + "01"}, ${auto})`;
      const [{ id: row }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref, category_id)
        values (${hh}, ${acc}, 'income', 'booked', 'bank', 246959, ${today}, 'Emolumenti ACME', 'bank-s', ${auto}) returning id`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const loose = await store.loadLooseRows!(acc, today as never);
      expect(loose.map((l) => l.id)).toEqual([row]);
      const { candidates } = await store.loadExisting(acc, today as never);
      const virtual = candidates.find((c) => c.id.startsWith("v:"))!;
      const target = { bankAccountId: ba, uid: "u-acc", userId: user, householdId: hh, accountId: acc, openingDate: "2026-01-01" as const, syncFrom: null, lastSyncedAt: null, connectionCreatedAt: new Date() };
      await store.apply(target, [], { [virtual.id]: virtual.entry! }, [{ rowId: row, source: "row", movement: loose[0].movement, transactionIds: [virtual.id] }]);

      const after = await tx`select source, amount_cents, bank_ref, recurring_rule_id is not null as from_rule from transactions where household_id = ${hh} and kind = 'income'`;
      expect(after.map((r) => [r.source, Number(r.amount_cents), r.bank_ref, r.from_rule])).toEqual([["rule", 246959, "bank-s", true]]);

      const [{ id: batch }] = await tx<{ id: string }[]>`select id from bank_sync_batches where bank_account_id = ${ba}`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user, role: "authenticated" })}, true)`;
      await tx`select undo_bank_sync(${batch})`;
      const undone = await tx`select id, source, bank_ref from transactions where household_id = ${hh} and kind = 'income'`;
      expect(undone.map((r) => [r.id, r.source, r.bank_ref])).toEqual([[row, "bank", "bank-s"]]);
    });
  });
});

describe.skipIf(!sql)("bank sync store fee rows (#160)", () => {
  it("loads the fee row of a reconciled payment and merges the bank's fee movement into it", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      const [{ id: conn }] = await tx<{ id: string }[]>`
        insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
        values (${user}, ${hh}, 'Banca', 'IT', 'v1.a.b.c', now() + interval '1 day') returning id`;
      const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, 'u-acc', ${acc}, now()) returning id`;
      const [{ id: pay }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref)
        values (${hh}, ${acc}, 'expense', 'booked', 'rule', -4646, '2026-12-03', 'Tasse', 'bank-p') returning id`;
      const [{ id: fee }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, parent_transaction_id)
        values (${hh}, ${acc}, 'expense', 'booked', 'rule', -90, '2026-12-03', 'Spese', ${pay}) returning id`;
      const [{ id: row }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref)
        values (${hh}, ${acc}, 'expense', 'booked', 'bank', -90, '2026-12-04', 'Commissioni', 'bank-f') returning id`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const { candidates, fees } = await store.loadExisting(acc, "2026-12-01");
      expect(candidates.map((c) => c.id)).not.toContain(fee);
      expect(fees).toEqual([{ id: fee, parentId: pay, bookedOn: "2026-12-03", amountCents: -90, bankRef: null }]);

      const target = { bankAccountId: ba, uid: "u-acc", userId: user, householdId: hh, accountId: acc, openingDate: "2026-01-01" as const, syncFrom: null, lastSyncedAt: null, connectionCreatedAt: new Date() };
      const loose = await store.loadLooseRows!(acc, "2026-12-01");
      await store.apply(target, [], {}, [{ rowId: row, source: "row", movement: loose[0].movement, transactionIds: [fee] }]);
      const after = await tx`select id, bank_ref from transactions where household_id = ${hh} order by amount_cents`;
      expect(after.map((r) => [r.id, r.bank_ref])).toEqual([[pay, "bank-p"], [fee, "bank-f"]]);
    });
  });
});

describe.skipIf(!sql)("link_bank_row (#144)", () => {
  it("lets a member merge a bank row into the payment just recorded, and refuses foreign rows", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      await tx`insert into household_members (household_id, user_id, display_name, role) values (${hh}, ${user}, 'Test', 'admin')`;
      const [{ id: bank }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description, bank_ref)
        values (${hh}, ${acc}, 'income', 'booked', 'bank', 246959, '2026-12-02', 'Emolumenti', 'bank-l') returning id`;
      const [{ id: paid }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description)
        values (${hh}, ${acc}, 'income', 'booked', 'rule', 220000, '2026-12-04', 'Stipendio') returning id`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user, role: "authenticated" })}, true)`;
      await tx`select link_bank_row(${bank}, ${paid})`;
      const rows = await tx`select id, amount_cents, bank_ref, booked_on::text as on from transactions where household_id = ${hh}`;
      expect(rows.map((r) => [r.id, Number(r.amount_cents), r.bank_ref, r.on])).toEqual([[paid, 246959, "bank-l", "2026-12-02"]]);
      await expect(tx`select link_bank_row(${paid}, ${paid})`).rejects.toThrow();
    });
  });
});

describe.skipIf(!sql)("bank sync store queued items re-matching (#144)", () => {
  it("settles a queued item into its expectation and undo puts it back in the queue", async () => {
    await withAccount(async (tx, { hh, acc }) => {
      const [{ id: user }] = await tx<{ id: string }[]>`select id from auth.users limit 1`;
      const [{ id: conn }] = await tx<{ id: string }[]>`
        insert into bank_connections (user_id, household_id, aspsp_name, aspsp_country, session_id_sealed, valid_until)
        values (${user}, ${hh}, 'Banca', 'IT', 'v1.a.b.c', now() + interval '1 day') returning id`;
      const [{ id: ba }] = await tx<{ id: string }[]>`insert into bank_accounts (connection_id, uid, account_id, sync_confirmed_at) values (${conn}, 'u-acc', ${acc}, now()) returning id`;
      const [{ id: planned }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description)
        values (${hh}, ${acc}, 'expense', 'planned', 'rule', -20000, '2026-12-03', 'Risparmi') returning id`;
      const [{ id: review }] = await tx<{ id: string }[]>`
        insert into bank_sync_reviews (household_id, account_id, bank_ref, booked_on, amount_cents, description, reason)
        values (${hh}, ${acc}, 'bank-q', '2026-12-03', -25000, 'Bonifico Risparmi', 'amount_differs') returning id`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const loose = await store.loadLooseRows!(acc, "2026-12-01");
      expect(loose).toMatchObject([{ id: review, source: "review" }]);
      const target = { bankAccountId: ba, uid: "u-acc", userId: user, householdId: hh, accountId: acc, openingDate: "2026-01-01" as const, syncFrom: null, lastSyncedAt: null, connectionCreatedAt: new Date() };
      await store.apply(target, [], {}, [{ rowId: review, source: "review", movement: loose[0].movement, transactionIds: [planned] }]);
      const [row] = await tx`select status, amount_cents, bank_ref from transactions where id = ${planned}`;
      expect([row.status, Number(row.amount_cents), row.bank_ref]).toEqual(["booked", -25000, "bank-q"]);
      const [settled] = await tx`select resolution from bank_sync_reviews where id = ${review}`;
      expect(settled.resolution).toBe("matched");

      const [{ id: batch }] = await tx<{ id: string }[]>`select id from bank_sync_batches where bank_account_id = ${ba}`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user, role: "authenticated" })}, true)`;
      await tx`select undo_bank_sync(${batch})`;
      const [back] = await tx`select resolution from bank_sync_reviews where id = ${review}`;
      const [restored] = await tx`select status, amount_cents, bank_ref from transactions where id = ${planned}`;
      expect([back.resolution, restored.status, Number(restored.amount_cents), restored.bank_ref]).toEqual([null, "planned", -20000, null]);
    });
  });
});

describe.skipIf(!sql)("bank sync store trash tombstones (#106)", () => {
  it("treats refs of bank movements moved to the trash as known", async () => {
    await withAccount(async (tx, { acc }) => {
      await tx`insert into bank_ref_tombstones (account_id, bank_ref) values (${acc}, 'gone-1')`;
      const store = createPostgresBankSyncStore(tx as unknown as Sql);
      const { reviewRefs } = await store.loadExisting(acc, "2026-01-01" as never);
      expect(reviewRefs).toContain("gone-1");
    });
  });
});

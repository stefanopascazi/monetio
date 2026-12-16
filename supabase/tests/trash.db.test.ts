// Trash (migration 0058) against a real database, in rolled-back transactions.
// Run on the local stack: npm run test:db. Skipped everywhere else (see localTestDbUrl).
import postgres, { type Sql, type TransactionSql } from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { cleanUrl, sslFor } from "../../scripts/db/ssl.ts";
import { localTestDbUrl } from "./local-db.ts";

const url = localTestDbUrl(process.env);
const sql: Sql | null = url ? postgres(cleanUrl(url), { ssl: sslFor(url), max: 1, onnotice: () => {} }) : null;
afterAll(async () => {
  await sql?.end();
});

class Rollback extends Error {}

interface Fixture {
  tx: TransactionSql;
  hh: string;
  acc: string;
  other: string;
  /** Runs the next statements as the household member. */
  asMember: () => Promise<void>;
  tr: (row: Record<string, unknown>) => Promise<string>;
  count: (where: string, id: string) => Promise<number>;
}

async function withHousehold(fn: (f: Fixture) => Promise<void>) {
  await sql!
    .begin(async (tx) => {
      const [{ id: user }] = await tx<{ id: string }[]>`insert into auth.users (id, email) values (gen_random_uuid(), 'trash@example.com') returning id`;
      const [{ id: hh }] = await tx<{ id: string }[]>`insert into households (name) values ('Test cestino') returning id`;
      await tx`insert into household_members (household_id, display_name, role, user_id) values (${hh}, 'Membro', 'admin', ${user})`;
      const [{ id: acc }] = await tx<{ id: string }[]>`insert into accounts (household_id, name) values (${hh}, 'Conto') returning id`;
      const [{ id: other }] = await tx<{ id: string }[]>`insert into accounts (household_id, name) values (${hh}, 'Risparmi') returning id`;
      const base = { household_id: hh, account_id: acc, kind: "expense", status: "booked", source: "manual", amount_cents: -1000, booked_on: "2026-12-10", description: "Spesa" };
      await fn({
        tx,
        hh,
        acc,
        other,
        asMember: async () => {
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user, role: "authenticated" })}, true)`;
          await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
          await tx`set local role authenticated`;
        },
        tr: async (row) => (await tx<{ id: string }[]>`insert into transactions ${tx({ ...base, ...row } as never)} returning id`)[0].id,
        count: async (where, id) => (await tx.unsafe(`select count(*)::int as n from transactions where ${where} = $1`, [id]))[0].n,
      });
      throw new Rollback();
    })
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
}

const balance = async (tx: TransactionSql, acc: string) => Number((await tx`select balance_cents from account_balances where account_id = ${acc}`)[0]?.balance_cents ?? 0);

describe.skipIf(!sql)("trash", () => {
  it("moves a payment with its fee out of balances and puts both back", async () => {
    await withHousehold(async ({ tx, acc, asMember, tr, count }) => {
      const pay = await tr({ payment_method: "bank_transfer" });
      await tr({ parent_transaction_id: pay, amount_cents: -100, description: "Commissione" });
      const before = await balance(tx, acc);
      await asMember();
      const [{ item }] = await tx`select trash_transaction(${pay}) as item`;
      await tx`reset role`;
      expect(await count("account_id", acc)).toBe(0);
      expect(await balance(tx, acc)).toBe(before + 1100);
      await asMember();
      expect(await tx`select label, kind from trash_items where id = ${item}`).toEqual([{ label: "Spesa", kind: "transaction" }]);
      await tx`select restore_trash_item(${item})`;
      await tx`reset role`;
      expect(await count("account_id", acc)).toBe(2);
      expect(await balance(tx, acc)).toBe(before);
    });
  });

  it("keeps the snapshot away from clients", async () => {
    await withHousehold(async ({ tx, asMember, tr }) => {
      const id = await tr({});
      await asMember();
      await tx`select trash_transaction(${id})`;
      await expect(tx.savepoint((sp) => sp`select payload from trash_items`)).rejects.toThrow(/permission denied/);
    });
  });

  it("trashes and restores both sides of a transfer", async () => {
    await withHousehold(async ({ tx, acc, other, asMember, tr, count }) => {
      const g = crypto.randomUUID();
      const out = await tr({ kind: "transfer", counterpart_account_id: other, transfer_group_id: g, amount_cents: -500 });
      await tr({ account_id: other, kind: "transfer", counterpart_account_id: acc, transfer_group_id: g, amount_cents: 500 });
      await asMember();
      const [{ item }] = await tx`select trash_transaction(${out}) as item`;
      expect(await count("transfer_group_id", g)).toBe(0);
      await tx`select restore_trash_item(${item})`;
      expect(await count("transfer_group_id", g)).toBe(2);
    });
  });

  it("remembers deleted bank movements until they are restored", async () => {
    await withHousehold(async ({ tx, acc, asMember, tr }) => {
      const id = await tr({ source: "bank", bank_ref: "ref-1" });
      await asMember();
      const [{ item }] = await tx`select trash_transaction(${id}) as item`;
      expect(await tx`select bank_ref from bank_ref_tombstones where account_id = ${acc}`).toEqual([{ bank_ref: "ref-1" }]);
      await tx`select purge_trash_item(${item})`;
      // Emptying the trash keeps the tombstone: the movement must not come back with the next sync.
      expect((await tx`select 1 from bank_ref_tombstones where account_id = ${acc}`).length).toBe(1);
    });
    await withHousehold(async ({ tx, acc, asMember, tr }) => {
      const id = await tr({ source: "bank", bank_ref: "ref-2" });
      await asMember();
      const [{ item }] = await tx`select trash_transaction(${id}) as item`;
      await tx`select restore_trash_item(${item})`;
      expect((await tx`select 1 from bank_ref_tombstones where account_id = ${acc}`).length).toBe(0);
    });
  });

  it("restores a rule with its overrides and relinks its movements", async () => {
    await withHousehold(async ({ tx, hh, acc, asMember, tr, count }) => {
      const [{ id: rule }] = await tx<{ id: string }[]>`
        insert into recurring_rules (household_id, account_id, kind, description, amount_cents, start_date)
        values (${hh}, ${acc}, 'expense', 'Affitto', -50000, '2026-01-01') returning id`;
      await tx`insert into rule_occurrence_overrides (household_id, rule_id, period, amount_cents, due_date) values (${hh}, ${rule}, '2026-12', -51000, '2026-12-01')`;
      await tr({ recurring_rule_id: rule, occurrence_date: "2026-11-01", booked_on: "2026-11-01" });
      await asMember();
      const [{ item }] = await tx`select trash_rule(${rule}) as item`;
      await tx`reset role`;
      expect(await count("recurring_rule_id", rule)).toBe(0);
      await asMember();
      expect((await tx`select restore_trash_item(${item}) as kind`)[0].kind).toBe("rule");
      await tx`reset role`;
      expect(await count("recurring_rule_id", rule)).toBe(1);
      expect((await tx`select 1 from rule_occurrence_overrides where rule_id = ${rule}`).length).toBe(1);
    });
  });

  it("restores a contribution and relinks its movements", async () => {
    await withHousehold(async ({ tx, hh, acc, other, asMember, tr, count }) => {
      const [{ id: c }] = await tx<{ id: string }[]>`
        insert into contribution_rules (household_id, from_account_id, to_account_id, description, fixed_cents, day_of_month, start_date)
        values (${hh}, ${acc}, ${other}, 'Quota', 30000, 1, '2026-01-01') returning id`;
      await tr({ contribution_rule_id: c, occurrence_date: "2026-11-01" });
      await asMember();
      const [{ item }] = await tx`select trash_contribution(${c}) as item`;
      await tx`select restore_trash_item(${item})`;
      await tx`reset role`;
      expect(await count("contribution_rule_id", c)).toBe(1);
    });
  });

  it("clears references to rows deleted meanwhile and refuses an occurrence recorded again", async () => {
    await withHousehold(async ({ tx, hh, acc, asMember, tr }) => {
      const [{ id: rule }] = await tx<{ id: string }[]>`
        insert into recurring_rules (household_id, account_id, kind, description, amount_cents, start_date)
        values (${hh}, ${acc}, 'expense', 'Luce', -4000, '2026-01-01') returning id`;
      const id = await tr({ recurring_rule_id: rule, occurrence_date: "2026-12-01" });
      await asMember();
      const [{ item }] = await tx`select trash_transaction(${id}) as item`;
      await tx`reset role`;
      await tx`delete from recurring_rules where id = ${rule}`;
      await asMember();
      await tx`select restore_trash_item(${item})`;
      await tx`reset role`;
      expect((await tx`select recurring_rule_id from transactions where id = ${id}`)[0].recurring_rule_id).toBeNull();
    });
    await withHousehold(async ({ tx, hh, acc, asMember, tr }) => {
      const [{ id: rule }] = await tx<{ id: string }[]>`
        insert into recurring_rules (household_id, account_id, kind, description, amount_cents, start_date)
        values (${hh}, ${acc}, 'expense', 'Gas', -3000, '2026-01-01') returning id`;
      const id = await tr({ recurring_rule_id: rule, occurrence_date: "2026-12-01" });
      await asMember();
      const [{ item }] = await tx`select trash_transaction(${id}) as item`;
      await tx`reset role`;
      await tr({ recurring_rule_id: rule, occurrence_date: "2026-12-01", description: "Di nuovo" });
      await asMember();
      await expect(tx.savepoint((sp) => sp`select restore_trash_item(${item})`)).rejects.toMatchObject({ code: "23505" });
    });
  });

  it("hides items of accounts the member cannot see", async () => {
    await withHousehold(async ({ tx, hh, asMember }) => {
      const [{ id: owner }] = await tx<{ id: string }[]>`
        insert into household_members (household_id, display_name, role) values (${hh}, 'Altro', 'member') returning id`;
      const [{ id: priv }] = await tx<{ id: string }[]>`
        insert into accounts (household_id, name, visibility, owner_member_id) values (${hh}, 'Privato', 'private', ${owner}) returning id`;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into transactions (household_id, account_id, kind, status, source, amount_cents, booked_on, description)
        values (${hh}, ${priv}, 'expense', 'booked', 'manual', -100, '2026-12-01', 'Privata') returning id`;
      await tx`insert into trash_items (household_id, account_id, kind, label, payload) values (${hh}, ${priv}, 'transaction', 'Privata', '{}')`;
      await asMember();
      expect(await tx`select id from trash_items`).toEqual([]);
      await expect(tx.savepoint((sp) => sp`select trash_transaction(${id})`)).rejects.toMatchObject({ code: "P0002" });
    });
  });
});

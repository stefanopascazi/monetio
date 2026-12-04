import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/data/context", () => ({ getContext: vi.fn(async () => ({ userId: "user-1", householdId: "hh" })) }));
const entry = {
  key: "r:s|2026-12",
  source: "rule",
  ruleId: "s",
  date: "2026-12-03",
  occurrenceDate: "2026-12-03",
  accountId: "33333333-3333-4333-8333-333333333333",
  counterpartAccountId: null,
  categoryId: "salary",
  kind: "income",
  description: "Stipendio",
  amountCents: 220000,
  overdue: false,
  estimated: false,
  confirmed: false,
  paymentMethod: null,
  feeCents: 0,
};
vi.mock("@/lib/data/agenda", () => ({ loadAgenda: vi.fn(async () => ({ due: [entry], estimates: [] })) }));
vi.mock("@/lib/data/fee-category", () => ({ fetchFeeCategoryId: vi.fn(async () => null) }));
vi.mock("@/lib/data/sync", () => ({ fetchBankFedAccounts: vi.fn(async () => new Set(["33333333-3333-4333-8333-333333333333"])) }));

type DbError = { error: null | { code: string; message?: string } };
const insert = vi.fn<(rows: Record<string, unknown>[]) => Promise<DbError>>(async () => ({ error: null }));
const deleted = vi.fn<(ids: string[]) => Promise<DbError>>(async () => ({ error: null }));
const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<DbError>>(async () => ({ error: null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: () => ({
      insert,
      delete: () => ({ in: (_c: string, ids: string[]) => deleted(ids) }),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { account_id: "33333333-3333-4333-8333-333333333333" } }) }) }),
    }),
    rpc,
  })),
}));

const { extendBankMatch, matchBankMovements, rejectBankMatch, undoAutoMatch } = await import("./bank-matching");
const ROW = "11111111-1111-4111-8111-111111111111";
const EXP = "22222222-2222-4222-8222-222222222222";
const ACC = "33333333-3333-4333-8333-333333333333";

beforeEach(() => vi.clearAllMocks());

describe("matchBankMovements (#146)", () => {
  it("records an agenda occurrence as planned on the bank-fed account, then matches it", async () => {
    const res = await matchBankMovements([ROW], ["v:r:s|2026-12"]);
    expect(res.ok).toBe(true);
    const [rows] = insert.mock.calls[0];
    expect(rows[0]).toMatchObject({ account_id: ACC, status: "planned", recurring_rule_id: "s" });
    expect(rpc).toHaveBeenCalledWith("match_bank_rows", { p_rows: [ROW], p_ids: [rows[0].id] });
  });

  it("removes the recorded occurrence when the match fails", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "P0002" } });
    const res = await matchBankMovements([ROW], ["v:r:s|2026-12", EXP]);
    expect(res.ok).toBe(false);
    expect(deleted).toHaveBeenCalledWith([insert.mock.calls[0][0][0].id]);
  });

  it("refuses N:M selections and invalid ids without touching the database", async () => {
    expect((await matchBankMovements([ROW, ROW], [EXP, EXP])).ok).toBe(false);
    expect((await matchBankMovements(["x"], [EXP])).ok).toBe(false);
    expect((await matchBankMovements([ROW], ["drop table"])).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("fails cleanly when the occurrence is no longer open", async () => {
    const res = await matchBankMovements([ROW], ["v:r:other|2026-12"]);
    expect(res.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("rejectBankMatch and undoAutoMatch", () => {
  it("call their RPCs", async () => {
    expect((await rejectBankMatch(ROW, [EXP, "v:r:s|2026-12"])).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("reject_bank_match", { p_row: ROW, p_expectations: [EXP, "v:r:s|2026-12"] });
    expect((await undoAutoMatch(ROW, "ref-1")).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("unmatch_bank", { p_account: ROW, p_ref: "ref-1" });
  });
});

describe("learning from edited proposals and extending matches (#146)", () => {
  it("rejects the proposed expectations the person took out, before matching", async () => {
    await matchBankMovements([ROW], [EXP], ["v:r:s|2026-12"]);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["reject_bank_match", "match_bank_rows"]);
    expect(rpc).toHaveBeenCalledWith("reject_bank_match", { p_row: ROW, p_expectations: ["v:r:s|2026-12"] });
  });

  it("extends a match, recording agenda occurrences on the operation's account", async () => {
    expect((await extendBankMatch(ACC, "ref-1", ["v:r:s|2026-12"])).ok).toBe(true);
    const [rows] = insert.mock.calls[0];
    expect(rpc).toHaveBeenCalledWith("extend_bank_match", { p_account: ACC, p_ref: "ref-1", p_ids: [rows[0].id] });
  });

  it("removes what it recorded when the extension fails", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "22023" } });
    expect((await extendBankMatch(ACC, "ref-1", ["v:r:s|2026-12"])).ok).toBe(false);
    expect(deleted).toHaveBeenCalledWith([insert.mock.calls[0][0][0].id]);
  });
});

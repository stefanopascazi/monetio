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
  accountId: "acc",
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
vi.mock("@/lib/data/agenda", () => ({ loadAgenda: vi.fn(async () => ({ due: [entry] })) }));
vi.mock("@/lib/data/fee-category", () => ({ fetchFeeCategoryId: vi.fn(async () => null) }));
const options = vi.fn();
vi.mock("@/lib/data/bank-row-options", () => ({ loadBankRowOptions: (...a: unknown[]) => options(...a) }));

const insert = vi.fn(async () => ({ error: null }));
const del = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }));
const maybeSingle = vi.fn(async () => ({ data: { account_id: "acc" } }));
const rpc = vi.fn(async () => ({ error: null as null | { code: string } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: () => ({ insert, delete: del, select: () => ({ eq: () => ({ maybeSingle }) }) }),
    rpc,
  })),
}));

const { markEntryPaid } = await import("./rules");
const bankRow = "11111111-2222-3333-4444-555555555555";
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const option = { id: bankRow, accountId: "acc", bookedOn: "2026-12-02", amountCents: 246959, description: "Emolumenti", categoryId: null };

beforeEach(() => vi.clearAllMocks());

describe("markEntryPaid with bank movements (#144)", () => {
  it("asks first when the bank already brought a compatible movement", async () => {
    options.mockResolvedValue([option]);
    const res = await markEntryPaid(entry.key, {}, form({ amountCents: "220000", bookedOn: "2026-12-04" }));
    expect(res).toEqual({ ok: false, bankMatches: [option] });
    expect(insert).not.toHaveBeenCalled();
    expect(options).toHaveBeenCalledWith(expect.anything(), ["acc"], "2026-11-28", "2026-12-09");
  });

  it("records and links the chosen bank movement", async () => {
    const res = await markEntryPaid(entry.key, {}, form({ amountCents: "220000", bookedOn: "2026-12-04", bankRow }));
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/collegato/);
    const rows = (insert.mock.calls[0] as unknown as [Record<string, unknown>[]])[0];
    expect(rpc).toHaveBeenCalledWith("link_bank_row", { p_row: bankRow, p_transaction: rows[0].id });
  });

  it("removes the recorded payment when linking fails", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "P0002" } });
    const res = await markEntryPaid(entry.key, {}, form({ amountCents: "220000", bookedOn: "2026-12-04", bankRow }));
    expect(res).toMatchObject({ ok: false, message: "Il movimento della banca non è più disponibile." });
    expect(del).toHaveBeenCalled();
  });

  it("records a new movement when told so, without looking for bank movements", async () => {
    const res = await markEntryPaid(entry.key, {}, form({ amountCents: "220000", bookedOn: "2026-12-04", bankRow: "none" }));
    expect(res.ok).toBe(true);
    expect(options).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});

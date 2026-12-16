import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/data/context", () => ({ getContext: vi.fn(async () => ({ userId: "user-1", householdId: "hh" })) }));
vi.mock("@/lib/data/agenda", () => ({ loadAgenda: vi.fn() }));
vi.mock("@/lib/data/sync", () => ({ bookPassedOccurrences: vi.fn() }));
vi.mock("@/lib/data/fee-category", () => ({ fetchFeeCategoryId: vi.fn() }));
vi.mock("@/lib/data/fee-sync", () => ({ syncFee: vi.fn() }));
vi.mock("@/lib/data/category-matches", () => ({ applyCategoryChoice: vi.fn(), followsMatch: vi.fn() }));
vi.mock("@/lib/data/bank-row-options", () => ({ loadBankRowOptions: vi.fn() }));

type DbError = { error: null | { code: string; message?: string } };
const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<DbError>>(async () => ({ error: null }));
let current: Record<string, unknown> | null = null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: current }) }) }) }),
    rpc,
  })),
}));

const { purgeTrashItem, restoreTrashItem } = await import("./trash");
const { deleteTransaction } = await import("./transactions");
const { deleteContribution, deleteRule } = await import("./rules");
const id = "11111111-2222-4333-8444-555555555555";

describe("trash actions", () => {
  beforeEach(() => {
    rpc.mockClear();
    rpc.mockResolvedValue({ error: null });
    current = null;
  });

  it("moves movements, rules and contributions to the trash", async () => {
    current = { parent_transaction_id: null };
    expect(await deleteTransaction(id)).toMatchObject({ ok: true, message: "Movimento spostato nel cestino." });
    expect(rpc).toHaveBeenLastCalledWith("trash_transaction", { p_id: id });
    expect(await deleteRule(id)).toMatchObject({ ok: true, message: "Ricorrenza spostata nel cestino." });
    expect(rpc).toHaveBeenLastCalledWith("trash_rule", { p_id: id });
    expect(await deleteContribution(id)).toMatchObject({ ok: true, message: "Quota spostata nel cestino." });
    expect(rpc).toHaveBeenLastCalledWith("trash_contribution", { p_id: id });
  });

  it("keeps fee rows tied to their payment", async () => {
    current = { parent_transaction_id: "p1" };
    expect((await deleteTransaction(id)).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("restores and purges items", async () => {
    expect(await restoreTrashItem(id)).toMatchObject({ ok: true, message: "Ripristinato." });
    expect(rpc).toHaveBeenLastCalledWith("restore_trash_item", { p_id: id });
    expect(await purgeTrashItem(id)).toMatchObject({ ok: true, message: "Eliminato definitivamente." });
    expect(rpc).toHaveBeenLastCalledWith("purge_trash_item", { p_id: id });
  });

  it("explains a restore blocked by a movement recorded again", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "23505" } });
    expect(await restoreTrashItem(id)).toMatchObject({ ok: false, message: expect.stringContaining("registrato un movimento uguale") });
  });

  it("reports items no longer in the trash", async () => {
    rpc.mockResolvedValue({ error: { code: "P0002" } });
    expect((await restoreTrashItem(id)).message).toBe("Elemento non trovato nel cestino.");
    expect((await purgeTrashItem(id)).message).toBe("Elemento non trovato nel cestino.");
    expect((await restoreTrashItem("nope")).message).toBe("Elemento non trovato nel cestino.");
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./context", () => ({ activeHouseholdId: vi.fn(async () => "hh") }));
vi.mock("../supabase/server", () => ({ createClient: vi.fn() }));

const { mapTrashItem } = await import("./trash");

describe("mapTrashItem", () => {
  it("maps a database row", () => {
    expect(
      mapTrashItem({ id: "t1", kind: "transaction", label: "Spesa", amount_cents: "-1250", item_date: "2026-12-10", account_id: "a1", deleted_by: null, deleted_at: "2026-12-16T09:00:00Z" }),
    ).toEqual({ id: "t1", kind: "transaction", label: "Spesa", amountCents: -1250, itemDate: "2026-12-10", accountId: "a1", deletedBy: null, deletedAt: "2026-12-16T09:00:00Z" });
  });

  it("keeps missing amount and date as null", () => {
    const item = mapTrashItem({ id: "r1", kind: "rule", label: "Affitto", amount_cents: null, item_date: null, account_id: "a1", deleted_by: "u1", deleted_at: "x" });
    expect(item.amountCents).toBeNull();
    expect(item.itemDate).toBeNull();
    expect(item.deletedBy).toBe("u1");
  });
});

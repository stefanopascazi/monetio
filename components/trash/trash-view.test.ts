import { describe, expect, it } from "vitest";
import { toTrashRows } from "./trash-view";

const now = new Date("2026-12-16T10:00:00Z");

describe("toTrashRows", () => {
  it("names account and member and shows the time left", () => {
    const [row] = toTrashRows(
      [{ id: "t1", kind: "transaction", label: "Spesa", amountCents: -1250, itemDate: "2026-12-10", accountId: "a1", deletedBy: "u1", deletedAt: "2026-12-15T23:30:00Z" }],
      { a1: "Conto cointestato" },
      { u1: "Asha" },
      now,
    );
    expect(row).toEqual({
      id: "t1",
      kind: "transaction",
      label: "Spesa",
      amountCents: -1250,
      detail: "Conto cointestato · 10 dic 2026",
      // Late evening UTC is already the next day in Rome.
      deleted: "Eliminato da Asha il 16 dic 2026",
      left: "Ancora 29 giorni",
    });
  });

  it("works without a known member or a date", () => {
    const [row] = toTrashRows([{ id: "r1", kind: "rule", label: "Affitto", amountCents: null, itemDate: null, accountId: "x", deletedBy: null, deletedAt: "2026-11-16T11:00:00Z" }], {}, {}, now);
    expect(row.detail).toBe("Conto");
    expect(row.deleted).toBe("Eliminato il 16 nov 2026");
    expect(row.left).toBe("Ultimo giorno");
  });
});

import { describe, expect, it } from "vitest";
import type { BankMovement } from "../sync/normalize";
import { scoreEdge, tolerance } from "./score";
import type { Candidate } from "./types";

const m: BankMovement = { ref: "r", bookedOn: "2026-12-03", amountCents: -5000, description: "Bonifico", counterpartyIban: null };
const c: Candidate = { id: "c", bookedOn: "2026-12-03", amountCents: -5000, description: "Regola", fromRule: true, bankRef: null, counterpartId: null };

describe("scoreEdge", () => {
  it("rates an exact same-day rule match as exact with full score", () => {
    expect(scoreEdge(m, c)).toMatchObject({ tier: "exact", score: 0.8, reasons: ["exact_amount", "same_day"] });
  });

  it("decays with date and amount gaps", () => {
    const later = scoreEdge({ ...m, bookedOn: "2026-12-06" }, c)!;
    const off = scoreEdge({ ...m, amountCents: -5500 }, c)!;
    expect(later.score).toBeLessThan(0.8);
    expect(off).toMatchObject({ tier: "near" });
    expect(off.score).toBeLessThan(0.8);
  });

  it("returns null outside window, tolerance or sign", () => {
    expect(scoreEdge({ ...m, bookedOn: "2026-12-10" }, c)).toBeNull();
    expect(scoreEdge({ ...m, amountCents: -9000 }, c)).toBeNull();
    expect(scoreEdge({ ...m, amountCents: 5000 }, c)).toBeNull();
  });

  it("needs an exact amount for manual rows", () => {
    expect(scoreEdge({ ...m, amountCents: -5100 }, { ...c, fromRule: false })).toBeNull();
    expect(scoreEdge({ ...m, bookedOn: "2026-12-05" }, { ...c, fromRule: false })).toMatchObject({ tier: "duplicate" });
  });

  it("widens the tolerance with identity evidence", () => {
    expect(tolerance({}, false)).toBe(0.2);
    expect(tolerance({ schedule: "contribution" }, false)).toBe(0.35);
    expect(tolerance({}, true)).toBe(0.5);
    const edge = scoreEdge({ ...m, amountCents: -7000, counterpartyIban: "IT1" }, { ...c, counterpartId: "acc" }, { accountByIban: new Map([["IT1", "acc"]]) });
    expect(edge).toMatchObject({ tier: "near", identity: true });
  });
});

import { describe, expect, it } from "vitest";
import { expectationMeta, extendSummary, learnedLabel, manualSummary, rankExpectations } from "./match-format";

const bank = (id: string, amountCents: number, bookedOn = "2026-12-03") => ({ id, ref: id, bookedOn, amountCents, description: "Bonifico", categoryId: null });
const exp = (id: string, amountCents: number, description = id) => ({ id, bookedOn: "2026-12-03", amountCents, description, virtual: false, kind: "planned" as const, counterpartName: null });

describe("manualSummary", () => {
  it("needs both sides and no N:M selection", () => {
    expect(manualSummary([], [exp("a", -1)]).valid).toBe(false);
    expect(manualSummary([bank("1", -2), bank("2", -2)], [exp("a", -2), exp("b", -2)]).valid).toBe(false);
  });

  it("tells which expectation takes the difference", () => {
    const s = manualSummary([bank("1", -105000)], [exp("a", -80000, "Quota fissa"), exp("b", -23300, "Quota spesa")]);
    expect(s).toMatchObject({ valid: true, diffCents: -1700 });
    expect(s.note).toContain("Quota fissa");
  });

  it("refuses mixed signs and a difference that would flip the sign", () => {
    expect(manualSummary([bank("1", 100)], [exp("a", -100)]).valid).toBe(false);
    expect(manualSummary([bank("1", -10)], [exp("a", -100), exp("b", -50)]).valid).toBe(false);
  });

  it("explains several bank rows paying one expectation", () => {
    const s = manualSummary([bank("2", 120000, "2026-12-04"), bank("1", 100000, "2026-12-02")], [exp("s", 220000, "Stipendio")]);
    expect(s.valid).toBe(true);
    expect(s.note).toContain("02/12/2026");
  });
});

describe("rankExpectations", () => {
  it("keeps the same sign, closest amount first", () => {
    const out = rankExpectations(bank("1", -25000), [exp("far", -80000), exp("in", 25000), exp("near", -26950)]);
    expect(out.map((e) => e.id)).toEqual(["near", "far"]);
  });
});

describe("expectationMeta", () => {
  it("says what it is, where the transfer comes from and when", () => {
    expect(expectationMeta({ ...exp("e", 35000), kind: "estimate", counterpartName: "Conto Ste", bookedOn: "2026-12-02" })).toBe("Stima del mese · giroconto da Conto Ste · 2 dic 2026");
    expect(expectationMeta({ ...exp("e", -999), kind: "planned" })).toBe("Previsto · 3 dic 2026");
  });
});

describe("extendSummary", () => {
  const current = [{ id: "est", description: "Trasferimento", amountCents: 55000 }];
  it("keeps the bank amount and takes the new share from the largest matched expectation", () => {
    const s = extendSummary(current, [exp("sav", 5000)]);
    expect(s).toMatchObject({ valid: true, bankCents: 55000, expectedCents: 60000, diffCents: -5000 });
    expect(s.note).toMatch(/Trasferimento scende a 500,00/);
  });

  it("refuses nothing picked, opposite signs and shares larger than the largest expectation", () => {
    expect(extendSummary(current, []).valid).toBe(false);
    expect(extendSummary(current, [exp("x", -100)]).valid).toBe(false);
    expect(extendSummary(current, [exp("x", 60000)]).valid).toBe(false);
  });
});

describe("learnedLabel", () => {
  it("describes the habit", () => {
    expect(learnedLabel({ samples: 3, minCents: -25000, maxCents: -20000 })).toMatch(/^come le ultime 3 volte: tra 200,00\s€ e 250,00\s€$/);
    expect(learnedLabel({ samples: 1, minCents: 5000, maxCents: 5000 })).toMatch(/^come l'ultima volta: 50,00\s€$/);
  });
});

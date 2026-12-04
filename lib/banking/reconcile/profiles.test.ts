import { describe, expect, it } from "vitest";
import { bankWords, buildProfiles, type HistoryRow, inBand, profileWords, ruleRef } from "./profiles";

const h = (over: Partial<HistoryRow>): HistoryRow => ({
  ruleRef: "r:salary",
  amountCents: 246959,
  bankOn: "2026-11-02",
  occurrenceOn: "2026-10-31",
  bankDescription: "Emolumenti ACME SPA ID 0870400004697",
  counterpartyIban: null,
  ...over,
});

describe("buildProfiles", () => {
  it("learns amount band, day offset, recurring bank words and IBANs per rule", () => {
    const p = buildProfiles([
      h({}),
      h({ amountCents: 251000, bankOn: "2026-10-02", occurrenceOn: "2026-09-30", bankDescription: "Emolumenti ACME SPA ottobre", counterpartyIban: "IT00X" }),
      h({ ruleRef: "c:share", amountCents: -23300 }),
    ]).get("r:salary")!;
    expect(p).toEqual({ samples: 2, minCents: 246959, maxCents: 251000, offsetDays: 2, tokens: ["emolumenti"], ibans: ["IT00X"] });
  });

  it("keeps every clean word of a single match, never member names or codes", () => {
    const p = buildProfiles([h({ bankDescription: "Bonifico BEN Rossi Mario Risparmi investime 0870400004697389480543805438IT" })], new Set(["rossi", "mario"])).get("r:salary")!;
    expect(p.tokens).toEqual(["investime", "risparmi"]);
  });
});

describe("profile checks", () => {
  const p = buildProfiles([h({ amountCents: 220000 }), h({ amountCents: 246959 })]).get("r:salary")!;
  it("accepts amounts in the band widened by 10%, same sign, with enough matches", () => {
    expect(inBand(p, 260000)).toBe(true);
    expect(inBand(p, 300000)).toBe(false);
    expect(inBand(p, -230000)).toBe(false);
    expect(inBand(buildProfiles([h({})]).get("r:salary")!, 246959)).toBe(false);
  });

  it("finds learned words glued in the bank text", () => {
    expect(profileWords(p, "EMOLUMENTIACME dicembre")).toEqual(["emolumenti"]);
  });

  it("names rules and cleans bank words", () => {
    expect(ruleRef("x", null)).toBe("r:x");
    expect(ruleRef(null, "y")).toBe("c:y");
    expect(ruleRef(null, null)).toBeNull();
    expect(bankWords("Pagamento POS 12/11 Esselunga2")).toEqual([]);
  });
});

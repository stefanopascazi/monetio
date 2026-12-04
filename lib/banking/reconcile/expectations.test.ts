import { describe, expect, it } from "vitest";
import type { DueEntry } from "../../domain/schedule";
import { isVirtualId, virtualCandidates, virtualEntries } from "./expectations";

const entry = (over: Partial<DueEntry>): DueEntry => ({
  key: "r:rule1|2026-12",
  source: "rule",
  ruleId: "rule1",
  date: "2026-12-03",
  occurrenceDate: "2026-12-03",
  accountId: "acc",
  counterpartAccountId: null,
  categoryId: "cat",
  kind: "expense",
  description: "Affitto",
  amountCents: -80000,
  overdue: false,
  estimated: false,
  confirmed: false,
  paymentMethod: null,
  feeCents: 0,
  ...over,
});

describe("virtualCandidates", () => {
  it("gives estimate occurrences the estimate tolerance (#146)", () => {
    expect(virtualCandidates([entry({ estimate: true })], "acc", "2026-12-01", "2026-12-10")[0].schedule).toBe("estimate");
  });

  it("turns due entries of the account into rule candidates", () => {
    const [c] = virtualCandidates([entry({})], "acc", "2026-12-01", "2026-12-10");
    expect(c).toMatchObject({ id: "v:r:rule1|2026-12", amountCents: -80000, fromRule: true, bankRef: null, schedule: "due", categoryId: "cat" });
    expect(isVirtualId(c.id)).toBe(true);
  });

  it("flips the sign of a transfer received by the account", () => {
    const [c] = virtualCandidates([entry({ source: "contribution", kind: "transfer", counterpartAccountId: "joint", accountId: "other", estimated: true })], "joint", "2026-12-01", "2026-12-10");
    expect(c).toMatchObject({ amountCents: 80000, counterpartId: "other", schedule: "contribution", estimated: true });
  });

  it("skips other accounts and dates outside the window", () => {
    expect(virtualCandidates([entry({ accountId: "x" }), entry({ date: "2026-11-01" })], "acc", "2026-12-01", "2026-12-10")).toEqual([]);
  });

  it("maps candidate ids back to their entries", () => {
    const cands = virtualCandidates([entry({})], "acc", "2026-12-01", "2026-12-10");
    expect(Object.keys(virtualEntries([...cands, { ...cands[0], id: "real", entry: undefined }]))).toEqual(["v:r:rule1|2026-12"]);
  });
});

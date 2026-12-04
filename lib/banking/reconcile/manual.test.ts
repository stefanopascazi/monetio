import { describe, expect, it } from "vitest";
import { type BankRowOption, bankRowOptions, type ManualEntry, optionWindow } from "./manual";

const entry: ManualEntry = {
  accountId: "acc",
  counterpartAccountId: null,
  amountCents: 220000,
  description: "Stipendio",
  categoryId: "salary",
  schedule: "due",
  dates: ["2026-12-03", "2026-12-04"],
};
const row = (over: Partial<BankRowOption>): BankRowOption => ({ id: "r1", accountId: "acc", bookedOn: "2026-12-02", amountCents: 246959, description: "Emolumenti", categoryId: null, ...over });

describe("bankRowOptions", () => {
  it("offers a bank row with a close amount near the due or payment date", () => {
    expect(bankRowOptions(entry, [row({})]).map((r) => r.id)).toEqual(["r1"]);
  });

  it("ranks matching categories and exact amounts first, at most three", () => {
    const rows = [row({ id: "close" }), row({ id: "exact", amountCents: 220000 }), row({ id: "cat", categoryId: "salary", amountCents: 230000 }), row({ id: "x", amountCents: 210000 }), row({ id: "y", amountCents: 205000 })];
    const out = bankRowOptions(entry, rows).map((r) => r.id);
    expect(out).toHaveLength(3);
    expect(out.slice(0, 2)).toEqual(["cat", "exact"]);
  });

  it("skips other accounts, far dates, opposite signs and far amounts", () => {
    expect(bankRowOptions(entry, [row({ accountId: "other" }), row({ bookedOn: "2026-11-20" }), row({ amountCents: -246959 }), row({ amountCents: 500000 })])).toEqual([]);
  });

  it("looks at the receiving side of a transfer", () => {
    const transfer = { ...entry, amountCents: -80000, counterpartAccountId: "joint", description: "Quota", categoryId: null };
    expect(bankRowOptions(transfer, [row({ accountId: "joint", amountCents: 80000 })]).map((r) => r.id)).toEqual(["r1"]);
  });
});

describe("optionWindow", () => {
  it("spans the dates plus the rule window", () => {
    expect(optionWindow(["2026-12-04", "2026-12-03"])).toEqual({ from: "2026-11-28", to: "2026-12-09" });
  });
});

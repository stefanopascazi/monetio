import { describe, expect, it } from "vitest";
import { categorySpending, contributionAmount, contributionBase, roundToStep } from "./contribution";
import { contribution, txn } from "./fixtures";

describe("roundToStep", () => {
  it("rounds to the nearest step, halves up", () => {
    expect(roundToStep(14050, 1000)).toBe(14000);
    expect(roundToStep(14500, 1000)).toBe(15000);
    expect(roundToStep(15000, 1000)).toBe(15000);
    expect(roundToStep(0, 1000)).toBe(0);
    expect(roundToStep(-500, 1000)).toBe(0);
  });
});

describe("categorySpending", () => {
  it("sums net booked expenses for the account, categories and month", () => {
    const txns = [
      txn({ accountId: "joint", categoryId: "spesa", amountCents: -20000, bookedOn: "2026-10-03" }),
      txn({ accountId: "joint", categoryId: "spesa", amountCents: -8057, bookedOn: "2026-10-20" }),
      txn({ accountId: "joint", categoryId: "spesa", amountCents: 1000, bookedOn: "2026-10-21" }),
      txn({ accountId: "joint", categoryId: "luce", amountCents: -9000, bookedOn: "2026-10-05" }),
      txn({ accountId: "ste", categoryId: "spesa", amountCents: -5000, bookedOn: "2026-10-05" }),
      txn({ accountId: "joint", categoryId: "spesa", amountCents: -7000, bookedOn: "2026-11-01" }),
      txn({ accountId: "joint", categoryId: "spesa", amountCents: -7000, bookedOn: "2026-10-30", status: "planned" }),
    ];
    expect(categorySpending(txns, "joint", ["spesa"], "2026-10")).toBe(27057);
  });
});

describe("contributionAmount", () => {
  it("adds the fixed part to half the spending rounded to the nearest 10 euro", () => {
    // 800 + ROUND(280.57 / 2, -1) = 940
    expect(contributionAmount(contribution(), 28057)).toBe(94000);
    expect(contributionAmount(contribution({ sharePercent: 0 }), 28057)).toBe(80000);
  });

  it("splits the exact spending, then rounds the share to the nearest euro", () => {
    const share = contribution({ fixedCents: 0, sharePercent: 50, roundingCents: 100 });
    // 464.16 / 2 = 232.08 -> 232 (not 465 / 2 = 232.50)
    expect(contributionAmount(share, 46416)).toBe(23200);
    expect(contributionAmount(share, 34188)).toBe(17100);
    expect(contributionAmount(share, 34250)).toBe(17100);
    expect(contributionAmount(share, 34300)).toBe(17200);
  });

  it("keeps the exact amount for the card settlement without rounding", () => {
    expect(contributionAmount(contribution({ fixedCents: 0, sharePercent: 100, roundingCents: 1 }), 34188)).toBe(34188);
  });
});

describe("contributionBase", () => {
  const spending = (_: unknown, month: string) => (month === "2026-10" ? 36647 : month === "2026-11" ? 17100 : 0);

  it("uses the closed previous month when the offset is -1", () => {
    const c = contribution({ spendingMonthOffset: -1 });
    expect(contributionBase(c, "2026-11", "2026-11", spending)).toEqual({ baseCents: 36647, baseMonth: "2026-10", estimated: false });
  });

  it("estimates when the referenced month is open or future", () => {
    const c = contribution({ spendingMonthOffset: -1, estimatedSpendingCents: 45000 });
    expect(contributionBase(c, "2026-12", "2026-11", spending)).toEqual({ baseCents: 45000, baseMonth: "2026-11", estimated: true });
    expect(contributionBase(contribution(), "2027-01", "2026-11", spending)).toEqual({ baseCents: 45000, baseMonth: "2027-01", estimated: true });
  });
});

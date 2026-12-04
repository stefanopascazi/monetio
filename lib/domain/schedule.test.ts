import { describe, expect, it } from "vitest";
import { contribution, rule, txn } from "./fixtures";
import { autoBookings, bookedOccurrences, contributionKey, dueEntries, estimateEntries, horizonEnd, overrideMap, ruleKey, upcomingOccurrences } from "./schedule";
import type { RecurringRule } from "./types";

const today = "2026-11-05";

describe("bookedOccurrences", () => {
  it("collects rule and contribution keys", () => {
    const set = bookedOccurrences([
      txn({ amountCents: -1, bookedOn: "2026-11-01", recurringRuleId: "r1", occurrenceDate: "2026-11-01" }),
      txn({ amountCents: -1, bookedOn: "2026-10-28", contributionRuleId: "c1", occurrenceDate: "2026-10-28" }),
      txn({ amountCents: -1, bookedOn: "2026-10-28" }),
    ]);
    expect([...set]).toEqual([ruleKey("r1", "2026-11-01"), contributionKey("c1", "2026-10-28")]);
  });
});

describe("period matching", () => {
  it("keeps an occurrence paid when the rule's day changes within the month", () => {
    const paid = bookedOccurrences([txn({ amountCents: -1, bookedOn: "2026-11-03", recurringRuleId: "luce", occurrenceDate: "2026-11-15" })], [{ id: "luce", frequency: "monthly" }]);
    const moved = rule({ id: "luce", amountCents: -10000, schedule: "due", dayOfMonth: 3, startDate: "2026-11-01" });
    expect(dueEntries([moved], [], paid, today, () => 0, { lookbackDays: 30, horizonDays: 20 })).toEqual([]);
  });

  it("matches weekly rules by exact date", () => {
    expect(ruleKey("w", "2026-11-03", "weekly")).not.toBe(ruleKey("w", "2026-11-10", "weekly"));
    expect(ruleKey("m", "2026-11-03")).toBe(ruleKey("m", "2026-11-28"));
  });

  it("matches contributions by month", () => {
    expect(contributionKey("c", "2026-11-03")).toBe(contributionKey("c", "2026-11-28"));
  });
});

describe("autoBookings", () => {
  it("returns unbooked auto occurrences up to today", () => {
    const r = rule({ amountCents: -78110, dayOfMonth: 1, startDate: "2026-09-01" });
    const booked = new Set([ruleKey("r1", "2026-10-01")]);
    expect(autoBookings([r, rule({ id: "r2", amountCents: -1, schedule: "due" })], booked, today, "2026-09-15").map((e) => e.date)).toEqual([
      "2026-11-01",
    ]);
  });

  it("books an occurrence on its actual date and amount when one was entered", () => {
    const r = rule({ amountCents: -5000, dayOfMonth: 1, startDate: "2026-11-01" });
    const later = overrideMap([{ ruleId: "r1", period: "2026-11", amountCents: -6200, dueDate: "2026-11-10", note: null }]);
    expect(autoBookings([r], new Set(), today, "2026-10-01", later)).toEqual([]);
    const earlier = overrideMap([{ ruleId: "r1", period: "2026-12", amountCents: -6200, dueDate: "2026-11-04", note: null }]);
    expect(autoBookings([r], new Set([ruleKey("r1", "2026-11-01")]), today, "2026-10-01", earlier)).toMatchObject([
      { date: "2026-11-04", occurrenceDate: "2026-12-01", amountCents: -6200 },
    ]);
  });
});

describe("autoBookings on bank-fed accounts", () => {
  const fed = { accounts: new Set(["a1", "joint"]), days: 5 };

  it("returns occurrences up to the window ahead when every leg is bank-fed", () => {
    const r = rule({ amountCents: -5000, dayOfMonth: 9, startDate: "2026-11-01" });
    expect(autoBookings([r], new Set(), today, "2026-10-01")).toEqual([]);
    expect(autoBookings([r], new Set(), today, "2026-10-01", undefined, fed).map((e) => e.date)).toEqual(["2026-11-09"]);
    expect(autoBookings([rule({ amountCents: -1, dayOfMonth: 11, startDate: "2026-11-01" })], new Set(), today, "2026-10-01", undefined, fed)).toEqual([]);
  });

  it("keeps transfers toward an account without bank on today's limit", () => {
    const toJoint = rule({ amountCents: -5000, dayOfMonth: 9, startDate: "2026-11-01", kind: "transfer", counterpartAccountId: "joint" });
    const toCash = rule({ id: "r2", amountCents: -5000, dayOfMonth: 9, startDate: "2026-11-01", kind: "transfer", counterpartAccountId: "cash" });
    expect(autoBookings([toJoint, toCash], new Set(), today, "2026-10-01", undefined, fed).map((e) => e.ruleId)).toEqual(["r1"]);
  });
});

describe("rule entries with fees", () => {
  it("carry payment method and fee of bonifico/CBill rules", () => {
    const r = rule({ id: "b", amountCents: -5000, schedule: "due", dayOfMonth: 20, startDate: "2026-01-01", paymentMethod: "cbill", feeCents: 150 });
    const [e] = upcomingOccurrences([r, rule({ id: "p", amountCents: -1, dayOfMonth: 20, startDate: "2026-01-01" })], new Set(), "2026-11-15", 10);
    expect(e).toMatchObject({ paymentMethod: "cbill", feeCents: 150 });
    expect(upcomingOccurrences([rule({ id: "p", amountCents: -1, dayOfMonth: 20, startDate: "2026-01-01" })], new Set(), "2026-11-15", 10)[0]).toMatchObject({ paymentMethod: null, feeCents: 0 });
  });

  it("carry the fee of transfer rules", () => {
    const g = rule({ id: "g", kind: "transfer", counterpartAccountId: "joint", amountCents: -5000, schedule: "due", dayOfMonth: 20, startDate: "2026-01-01", feeCents: 100 });
    expect(upcomingOccurrences([g], new Set(), "2026-11-15", 10)[0]).toMatchObject({ kind: "transfer", paymentMethod: null, feeCents: 100 });
  });
});

describe("dueEntries", () => {
  const spending = () => 28057;

  it("lists unpaid due rules with overdue flag and contribution amounts", () => {
    const luce = rule({ id: "luce", amountCents: -10000, schedule: "due", dayOfMonth: 20, startDate: "2026-10-01" });
    const entries = dueEntries([luce], [contribution({ startDate: "2026-10-01" })], new Set([contributionKey("c1", "2026-10-28")]), today, spending, {
      lookbackDays: 30,
      horizonDays: 30,
    });
    expect(entries.map((e) => [e.key, e.amountCents, e.overdue, e.estimated])).toEqual([
      [ruleKey("luce", "2026-10-20"), -10000, true, false],
      [ruleKey("luce", "2026-11-20"), -10000, false, false],
      // Open month: max(actual 280.57, estimate 450) / 2 = 225 -> 230 (rounded up to 10), + 800.
      [contributionKey("c1", "2026-11-28"), -103000, false, true],
    ]);
  });

  it("uses the estimate for future months", () => {
    const entries = dueEntries([], [contribution({ dayOfMonth: 2 })], new Set(), today, spending, { lookbackDays: 0, horizonDays: 30 });
    expect(entries.map((e) => [e.date, e.amountCents])).toEqual([["2026-12-02", -(80000 + 23000)]]);
  });
});

describe("upcomingOccurrences", () => {
  it("includes every schedule and skips booked", () => {
    const rules = [rule({ amountCents: -1399, dayOfMonth: 10 }), rule({ id: "e", amountCents: -45000, schedule: "estimate", dayOfMonth: 30 })];
    expect(upcomingOccurrences(rules, new Set([ruleKey("r1", "2026-11-10")]), today, 40).map((e) => e.key)).toEqual([
      ruleKey("e", "2026-11-30"),
      ruleKey("r1", "2026-12-10"),
    ]);
  });
});

describe("horizonEnd", () => {
  it("returns the end of the target month", () => {
    expect(horizonEnd(today, 3)).toBe("2027-02-28");
  });
});

describe("occurrence overrides", () => {
  it("uses the actual bill amount and due date", () => {
    const luce = rule({ id: "luce", amountCents: -10000, schedule: "due", dayOfMonth: 15, startDate: "2026-11-01" });
    const overrides = overrideMap([{ ruleId: "luce", period: "2026-11", amountCents: -8740, dueDate: "2026-12-02", note: null }]);
    const [e] = dueEntries([luce], [], new Set(), today, () => 0, { lookbackDays: 0, horizonDays: 20, overrides });
    expect(e).toMatchObject({ date: "2026-12-02", occurrenceDate: "2026-11-15", amountCents: -8740, confirmed: true, key: ruleKey("luce", "2026-11-15") });
  });
});

describe("estimateEntries (#146)", () => {
  const est = (over: Partial<RecurringRule> = {}) => rule({ id: "est", schedule: "estimate", dayOfMonth: 2, ...over, amountCents: over.amountCents ?? -35000 });
  it("lists this month's estimates not recorded yet, flagged as estimates", () => {
    const [e] = estimateEntries([est()], new Set(), "2026-12-04");
    expect(e).toMatchObject({ key: ruleKey("est", "2026-12-02"), date: "2026-12-02", amountCents: -35000, estimate: true, overdue: false });
  });

  it("skips recorded, closed and inactive estimates and other schedules", () => {
    expect(estimateEntries([est()], new Set([ruleKey("est", "2026-12-02")]), "2026-12-04")).toEqual([]);
    const closed = overrideMap([{ ruleId: "est", period: "2026-12", amountCents: 0, dueDate: "2026-12-02", note: null }]);
    expect(estimateEntries([est()], new Set(), "2026-12-04", closed)).toEqual([]);
    expect(estimateEntries([est({ active: false }), est({ schedule: "due" })], new Set(), "2026-12-04")).toEqual([]);
  });
});

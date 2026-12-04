import { describe, expect, it } from "vitest";
import { FALLBACK_BANK_TEXT, groupBankOperations } from "./bank-operations";
import type { Transaction } from "./types";

const txn = (over: Partial<Transaction>): Transaction => ({
  id: "t",
  accountId: "acc",
  counterpartAccountId: null,
  categoryId: "cat",
  kind: "expense",
  status: "booked",
  amountCents: -1000,
  bookedOn: "2026-12-03",
  description: "Regola",
  notes: null,
  transferGroupId: null,
  paymentMethod: null,
  parentTransactionId: null,
  feeCents: null,
  recurringRuleId: null,
  contributionRuleId: null,
  occurrenceDate: null,
  source: "manual",
  createdBy: null,
  skipEstimates: false,
  inferredFrom: null,
  bankBookedOn: null,
  ...over,
});

describe("groupBankOperations", () => {
  it("shows a cumulative payment as one bank row with its total and the matched rows inside", () => {
    const rows = [
      txn({ id: "a", kind: "transfer", counterpartAccountId: "joint", amountCents: -80000, recurringRuleId: "r1", bankBatchRef: "B", bankDescription: "Bonifico BEN cointestato" }),
      txn({ id: "x", description: "Spesa", amountCents: -500 }),
      txn({ id: "b", kind: "transfer", counterpartAccountId: "joint", amountCents: -23300, contributionRuleId: "c1", bankBatchRef: "B", bankDescription: "Bonifico BEN cointestato" }),
    ];
    const out = groupBankOperations(rows);
    expect(out.map((r) => [r.id, r.description, r.amountCents, r.kind, r.counterpartAccountId])).toEqual([
      ["bank:a", "Bonifico BEN cointestato", -103300, "transfer", "joint"],
      ["x", "Spesa", -500, "expense", null],
    ]);
    expect(out[0].bankItems?.map((i) => i.id)).toEqual(["a", "b"]);
    expect(out[0].categoryId).toBeNull();
  });

  it("keeps batches of different accounts apart and falls back when the bank text is missing", () => {
    const out = groupBankOperations([txn({ id: "a", bankBatchRef: "B", recurringRuleId: "r" }), txn({ id: "b", bankBatchRef: "B", accountId: "other", recurringRuleId: "r" })]);
    expect(out).toHaveLength(2);
    expect(out[0].description).toBe(FALLBACK_BANK_TEXT);
  });

  it("shows a single matched expectation with the bank's text", () => {
    const out = groupBankOperations([txn({ id: "s", recurringRuleId: "r", bankRef: "R", bankDescription: "Emolumenti ACME", description: "Stipendio" })]);
    expect(out[0]).toMatchObject({ id: "bank:s", description: "Emolumenti ACME" });
    expect(out[0].bankItems?.[0].description).toBe("Stipendio");
  });

  it("leaves plain bank movements and unmatched rows alone", () => {
    const rows = [txn({ id: "p", source: "bank", bankRef: "P" }), txn({ id: "r", recurringRuleId: "r" })];
    expect(groupBankOperations(rows)).toEqual(rows);
  });
});

import { describe, expect, it } from "vitest";
import type { BankMovement } from "../sync/normalize";
import { type FeeRow, pairFees } from "./fees";
import type { LooseRow, Merge } from "./rematch";
import type { Candidate, Decision } from "./types";

const mv = (over: Partial<BankMovement>): BankMovement => ({ ref: "b1", bookedOn: "2026-12-04", amountCents: -4646, description: "Pagamento CBILL", counterpartyIban: null, ...over });
const payment: Candidate = { id: "pay", bookedOn: "2026-12-03", amountCents: -4646, description: "Tasse", fromRule: true, bankRef: null, counterpartId: null };
const fee: FeeRow = { id: "fee", parentId: "pay", bookedOn: "2026-12-03", amountCents: -90, bankRef: null };
const feeMove = mv({ ref: "b2", amountCents: -90, description: "Commissioni" });
const reconciled: Decision = { type: "reconcile", movement: mv({}), transactionIds: ["pay"] };

describe("pairFees", () => {
  it("turns the fee movement of a payment reconciled now into a reconcile of its fee row", () => {
    const { decisions } = pairFees([fee], [payment], [reconciled, { type: "insert", movement: feeMove }], []);
    expect(decisions[1]).toMatchObject({ type: "reconcile", movement: feeMove, transactionIds: ["fee"], reasons: ["exact_amount", "same_day", "fee"] });
  });

  it("merges a stored loose fee row when the payment was reconciled before", () => {
    const loose: LooseRow = { id: "row", movement: feeMove, categoryId: null };
    const { merges } = pairFees([fee], [{ ...payment, bankRef: "b1" }], [], [], [loose]);
    expect(merges).toMatchObject([{ rowId: "row", source: "row", transactionIds: ["fee"] }]);
  });

  it("pairs with a payment merged in the same run", () => {
    const merge: Merge = { rowId: "r1", source: "row", movement: mv({}), transactionIds: ["pay"] };
    const loose: LooseRow = { id: "row", movement: feeMove, categoryId: null };
    expect(pairFees([fee], [payment], [], [merge], [loose]).merges).toHaveLength(2);
  });

  it("leaves fees alone when the payment is not reconciled, the amount differs or the date is too far", () => {
    const insert: Decision = { type: "insert", movement: feeMove };
    expect(pairFees([fee], [payment], [insert], []).decisions).toEqual([insert]);
    const other: Decision = { type: "insert", movement: { ...feeMove, amountCents: -100 } };
    expect(pairFees([fee], [payment], [reconciled, other], []).decisions[1]).toBe(other);
    const late: Decision = { type: "insert", movement: { ...feeMove, bookedOn: "2026-12-09" } };
    expect(pairFees([fee], [payment], [reconciled, late], []).decisions[1]).toBe(late);
  });

  it("skips fee rows already reconciled, transfer legs and rows already merged", () => {
    const loose: LooseRow = { id: "row", movement: feeMove, categoryId: null };
    expect(pairFees([{ ...fee, bankRef: "x" }], [{ ...payment, bankRef: "b1" }], [], [], [loose]).merges).toEqual([]);
    const leg: Decision = { type: "insert", movement: feeMove, pairWith: { transactionId: "t", accountId: "a" } };
    expect(pairFees([fee], [payment], [reconciled, leg], []).decisions[1]).toBe(leg);
    const taken: Merge = { rowId: "row", source: "row", movement: feeMove, transactionIds: ["other"] };
    expect(pairFees([fee], [{ ...payment, bankRef: "b1" }], [], [taken], [loose]).merges).toEqual([taken]);
  });

  it("gives each movement to one fee row only, closest day first", () => {
    const fee2: FeeRow = { ...fee, id: "fee2" };
    const near: Decision = { type: "insert", movement: { ...feeMove, ref: "b3" } };
    const far: Decision = { type: "insert", movement: { ...feeMove, ref: "b4", bookedOn: "2026-12-06" } };
    const { decisions } = pairFees([fee, fee2], [payment], [reconciled, far, near], []);
    expect(decisions[2]).toMatchObject({ transactionIds: ["fee"] });
    expect(decisions[1]).toMatchObject({ transactionIds: ["fee2"] });
  });
});

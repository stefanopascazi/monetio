import { describe, expect, it } from "vitest";
import type { BankMovement } from "../sync/normalize";
import { type OwnBankRow, pairTransfers } from "./pairing";
import type { Decision } from "./types";

const mv = (over: Partial<BankMovement>): BankMovement => ({ ref: "r1", bookedOn: "2026-12-04", amountCents: 55000, description: "Ricarica conto", counterpartyIban: null, ...over });
const ins = (m: BankMovement): Decision => ({ type: "insert", movement: m });
const row = (over: Partial<OwnBankRow>): OwnBankRow => ({ id: "o1", accountId: "checking", bookedOn: "2026-12-03", amountCents: -55000, text: "Bonifico", iban: null, ...over });
const ctx = { accountId: "broker", accountIban: "IT00BROKER", accountByIban: new Map([["IT00CHECK", "checking"]]), names: new Set(["mario", "rossi"]) };
const pairOf = (d: Decision) => (d.type === "insert" ? (d.pairWith?.transactionId ?? null) : "n/a");

describe("pairTransfers", () => {
  it("pairs an amount-only inflow with the opposite outflow naming the account by IBAN", () => {
    expect(pairOf(pairTransfers([ins(mv({ description: "Movimento bancario" }))], [row({ iban: "IT00BROKER" })], ctx)[0])).toBe("o1");
  });

  it("pairs on transfer words or the owner's name", () => {
    expect(pairOf(pairTransfers([ins(mv({}))], [row({})], ctx)[0])).toBe("o1");
    expect(pairOf(pairTransfers([ins(mv({ description: "Movimento bancario" }))], [row({ text: "Bonifico BEN Mario Rossi" })], ctx)[0])).toBe("o1");
  });

  it("does not pair without evidence, out of window or with another amount", () => {
    expect(pairOf(pairTransfers([ins(mv({ description: "Steam" }))], [row({ text: "Pagamento POS" })], ctx)[0])).toBeNull();
    expect(pairOf(pairTransfers([ins(mv({}))], [row({ bookedOn: "2026-11-28" })], ctx)[0])).toBeNull();
    expect(pairOf(pairTransfers([ins(mv({}))], [row({ amountCents: -50000 })], ctx)[0])).toBeNull();
  });

  it("refuses ambiguous pairs in both directions", () => {
    expect(pairOf(pairTransfers([ins(mv({}))], [row({ id: "a" }), row({ id: "b", accountId: "savings" })], ctx)[0])).toBeNull();
    const two = pairTransfers([ins(mv({ ref: "x" })), ins(mv({ ref: "y" }))], [row({})], ctx);
    expect(two.map(pairOf)).toEqual([null, null]);
  });

  it("prefers the account named by the IBAN and ignores rows of the synced account", () => {
    const rows = [row({ id: "a" }), row({ id: "b", accountId: "savings" }), row({ id: "self", accountId: "broker" })];
    expect(pairOf(pairTransfers([ins(mv({ counterpartyIban: "IT00CHECK" }))], rows, ctx)[0])).toBe("a");
  });

  it("leaves reconcile and review decisions alone", () => {
    const d: Decision = { type: "reconcile", movement: mv({}), transactionIds: ["t"] };
    expect(pairTransfers([d], [row({})], ctx)[0]).toBe(d);
  });
});

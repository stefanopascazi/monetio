import { describe, expect, it } from "vitest";
import type { BankMovement } from "../sync/normalize";
import { type LooseRow, rematchLoose, takenIds } from "./rematch";
import type { Candidate } from "./types";

const mv = (over: Partial<BankMovement>): BankMovement => ({ ref: "b1", bookedOn: "2026-12-02", amountCents: 246959, description: "Emolumenti ACME", counterpartyIban: null, ...over });
const loose = (over: Partial<LooseRow> = {}): LooseRow => ({ id: "row1", movement: mv({}), categoryId: "salary", ...over });
const due: Candidate = { id: "v:r:s|2026-12", bookedOn: "2026-12-03", amountCents: 220000, description: "Stipendio", fromRule: true, bankRef: null, counterpartId: null, schedule: "due", categoryId: "salary" };

describe("rematchLoose", () => {
  it("merges a stored row into a due item using the row's own category as evidence", () => {
    expect(rematchLoose([loose()], [due], {})).toMatchObject([{ rowId: "row1", transactionIds: [due.id] }]);
  });

  it("settles queued items too, keeping their source", () => {
    const queued = loose({ id: "review1", source: "review", categoryId: null, movement: mv({ amountCents: 220000 }) });
    expect(rematchLoose([queued], [due], {})).toMatchObject([{ rowId: "review1", source: "review", transactionIds: [due.id] }]);
  });

  it("leaves uncertain rows alone (no evidence beyond a close amount)", () => {
    expect(rematchLoose([loose({ categoryId: null })], [due], {})).toEqual([]);
  });

  it("ignores the loose rows themselves, manual rows and expectations already taken", () => {
    const self: Candidate = { ...due, id: "row1", fromRule: false, amountCents: 246959 };
    const manual: Candidate = { ...due, id: "m", fromRule: false, amountCents: 246959, bookedOn: "2026-12-02" };
    expect(rematchLoose([loose()], [self, manual], {})).toEqual([]);
    expect(rematchLoose([loose()], [due], {}, new Set([due.id]))).toEqual([]);
  });
});

describe("takenIds", () => {
  it("collects reconciled and proposed ids", () => {
    expect([...takenIds([{ type: "reconcile", transactionIds: ["a", "b"] }, { type: "review", candidateId: "c" }, { type: "insert" }])]).toEqual(["a", "b", "c"]);
  });
});

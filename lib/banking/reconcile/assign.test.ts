import { describe, expect, it } from "vitest";
import type { BankMovement } from "../sync/normalize";
import { matchMovements } from "./assign";
import { type Candidate, type Decision, rejectionKey } from "./types";

const mv = (over: Partial<BankMovement>): BankMovement => ({ ref: "r1", bookedOn: "2026-12-03", amountCents: -5000, description: "Bonifico", counterpartyIban: null, ...over });
const cand = (over: Partial<Candidate>): Candidate => ({
  id: "t1",
  bookedOn: "2026-12-03",
  amountCents: -5000,
  description: "Regola",
  fromRule: true,
  bankRef: null,
  counterpartId: null,
  schedule: "auto",
  ...over,
});
const summary = (ds: Decision[]) =>
  Object.fromEntries(ds.map((d) => [d.movement.ref, d.type === "reconcile" ? d.transactionIds.join("+") : d.type === "review" ? `review:${d.reason}:${d.candidateId}` : d.type]));

// A cumulative transfer to a joint account and a transfer to savings on the same day.
const joint = [
  cand({ id: "fixed", amountCents: -80000, counterpartId: "joint", description: "Quota fissa", schedule: "due" }),
  cand({ id: "share", amountCents: -23300, counterpartId: "joint", description: "Quota spesa", schedule: "contribution" }),
  cand({ id: "loan", amountCents: -26950, counterpartId: "joint", description: "Quota finanziamento" }),
  cand({ id: "savings", amountCents: -20000, counterpartId: "savings", description: "Risparmi personali" }),
];
const cumulative = mv({ ref: "cum", amountCents: -130250, description: "Bonifico BEN Mario Rossi, Anna Bianchi" });
const toSavings = mv({ ref: "sav", amountCents: -25000, description: "Bonifico BEN Mario RossiRisparmi investime" });

describe("matchMovements (global assignment)", () => {
  it("does not depend on the order of the movements", () => {
    const a = summary(matchMovements([cumulative, toSavings], joint, [], { stopWords: new Set(["mario", "rossi"]) }));
    const b = summary(matchMovements([toSavings, cumulative], joint, [], { stopWords: new Set(["mario", "rossi"]) }));
    expect(a).toEqual(b);
    expect(a.cum).toBe("fixed+share+loan");
  });

  it("lets a close amount with matching text reconcile on its own", () => {
    const d = matchMovements([cumulative, toSavings], joint)[1];
    expect(d).toMatchObject({ type: "reconcile", transactionIds: ["savings"] });
    expect(d.type === "reconcile" && d.reasons).toContain("text");
  });

  it("vetoes candidates whose counterpart differs from the own account named by the IBAN", () => {
    const ctx = { accountByIban: new Map([["IT00SAV", "savings"]]) };
    const d = matchMovements([mv({ amountCents: -26000, counterpartyIban: "IT00SAV" })], joint, [], ctx)[0];
    expect(d).toMatchObject({ type: "reconcile", transactionIds: ["savings"] });
    expect(d.type === "reconcile" && d.reasons).toContain("iban");
  });

  it("inserts a payment to an own account when no expectation points there", () => {
    const ctx = { accountByIban: new Map([["IT00OTHER", "other"]]) };
    expect(matchMovements([mv({ amountCents: -26950, counterpartyIban: "IT00OTHER" })], joint, [], ctx)[0].type).toBe("insert");
  });

  it("proposes a close amount without identity evidence instead of applying it", () => {
    expect(matchMovements([mv({ amountCents: -5500 })], [cand({})])[0]).toMatchObject({ type: "review", reason: "amount_differs", candidateId: "t1" });
  });

  it("uses the learned category as identity evidence", () => {
    const ctx = { categoryOf: () => "salary" };
    const d = matchMovements([mv({ amountCents: 246959, description: "Emolumenti" })], [cand({ amountCents: 220000, schedule: "due", categoryId: "salary" })], [], ctx)[0];
    expect(d).toMatchObject({ type: "reconcile", transactionIds: ["t1"] });
  });

  it("allows estimates and contributions a wider gap than fixed rules", () => {
    expect(matchMovements([mv({ amountCents: -6500 })], [cand({ schedule: "estimate" })])[0].type).toBe("review");
    expect(matchMovements([mv({ amountCents: -6500 })], [cand({ schedule: "auto" })])[0].type).toBe("insert");
  });

  it("proposes instead of applying when two candidates score alike", () => {
    const cands = [cand({ id: "a", description: "Palestra" }), cand({ id: "b", description: "Palestra corsi" })];
    expect(matchMovements([mv({ amountCents: -5400, description: "Palestra" })], cands)[0]).toMatchObject({ type: "review", reason: "amount_differs" });
  });

  it("gives a contested candidate to the closest movement", () => {
    const d = matchMovements([mv({ ref: "far", bookedOn: "2026-12-06" }), mv({ ref: "near", bookedOn: "2026-12-03" })], [cand({})]);
    expect(summary(d)).toEqual({ far: "insert", near: "t1" });
  });

  it("never pairs what a person rejected, single or cumulative (#146)", () => {
    const rejected = new Set([rejectionKey("r1", "t1")]);
    expect(summary(matchMovements([mv({})], [cand({})], [], { rejected }))).toEqual({ r1: "insert" });
    const noLoan = new Set([rejectionKey("cum", "loan")]);
    expect(summary(matchMovements([cumulative], joint, [], { rejected: noLoan })).cum).not.toContain("loan");
  });
});

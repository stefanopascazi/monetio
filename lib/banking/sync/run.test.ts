import { describe, expect, it, vi } from "vitest";
import type { TransactionResource } from "../enable-banking/types";
import { countDecisions, enterReviews, matchContext, planRematch, planSync, type SyncStore, type SyncTarget, syncBankAccount, syncFloor, syncFrom } from "./run";

const target: SyncTarget = {
  bankAccountId: "ba1",
  uid: "u1",
  userId: "user-1",
  householdId: "h1",
  accountId: "acc1",
  openingDate: "2026-01-01",
  syncFrom: null,
  lastSyncedAt: null,
  connectionCreatedAt: new Date("2026-11-18T10:00:00Z"),
};
const now = new Date("2026-11-18T12:00:00Z");

const txn = (ref: string, date: string, amount: string, dir: "CRDT" | "DBIT" = "DBIT"): TransactionResource => ({
  entry_reference: ref,
  booking_date: date,
  transaction_amount: { currency: "EUR", amount },
  credit_debit_indicator: dir,
  status: "BOOK",
  remittance_information: [`Mov ${ref}`],
});

describe("syncFrom", () => {
  it("reads 30 days before the consent on the first sync, 7 days of overlap afterwards", () => {
    expect(syncFrom(target)).toBe("2026-10-19");
    expect(syncFrom({ ...target, lastSyncedAt: new Date("2026-11-18T06:00:00Z") })).toBe("2026-11-11");
  });

  it("never reads before the account's opening date", () => {
    expect(syncFrom({ ...target, openingDate: "2026-11-01" })).toBe("2026-11-01");
  });

  it("never reads before the day chosen in the preview, even with the overlap", () => {
    const confirmed = { ...target, syncFrom: "2026-11-15" as const, lastSyncedAt: new Date("2026-11-18T06:00:00Z") };
    expect(syncFrom(confirmed)).toBe("2026-11-15");
  });

  it("reads from the chosen day on the preview, even further back than 30 days", () => {
    expect(syncFrom({ ...target, syncFrom: "2026-06-01" })).toBe("2026-06-01");
  });
});

describe("syncFloor", () => {
  it("takes the later of opening date and chosen day", () => {
    expect(syncFloor({ openingDate: "2026-01-01", syncFrom: null })).toBe("2026-01-01");
    expect(syncFloor({ openingDate: "2026-01-01", syncFrom: "2026-03-01" })).toBe("2026-03-01");
    expect(syncFloor({ openingDate: "2026-05-01", syncFrom: "2026-03-01" })).toBe("2026-05-01");
  });
});

describe("planSync", () => {
  it("decides without writing and drops movements before the chosen day", async () => {
    const client = {
      getBalances: vi.fn(async () => []),
      getTransactions: vi.fn(async () => [txn("before", "2026-11-01", "5.00"), txn("after", "2026-11-12", "20.00")]),
    };
    const store = { loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })) };
    const plan = await planSync({ ...target, syncFrom: "2026-11-10" }, client, store);
    expect(client.getTransactions).toHaveBeenCalledWith("u1", "2026-11-10");
    expect(plan.decisions.map((d) => [d.type, d.movement.ref])).toEqual([["insert", "after"]]);
    expect(plan).toMatchObject({ from: "2026-11-10", balance: null, fetched: 2, balances: 0 });
  });
});

describe("planSync match context", () => {
  it("passes household IBANs to the matcher: a transfer to an own account reconciles its rule despite the amount", async () => {
    const out: TransactionResource = { ...txn("sav", "2026-11-12", "250.00"), creditor_account: { iban: "IT60 X054 2811 1010 0000 0123 456" } };
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => [out]) };
    const rule = { id: "r1", bookedOn: "2026-11-12" as const, amountCents: -20000, description: "Risparmi", fromRule: true, bankRef: null, counterpartId: "savings", schedule: "auto" as const };
    const store = {
      loadExisting: vi.fn(async () => ({ candidates: [rule], reviewRefs: [] })),
      loadMatchContext: vi.fn(async () => ({ ibans: [["IT60X0542811101000000123456", "savings"]] as [string, string][], names: [] })),
    };
    const plan = await planSync({ ...target, syncFrom: "2026-11-10" }, client, store);
    expect(plan.decisions[0]).toMatchObject({ type: "reconcile", transactionIds: ["r1"] });
  });
});

describe("planSync transfer pairing", () => {
  it("pairs a new movement with the opposite one stored on another own bank-fed account", async () => {
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => [txn("in", "2026-11-12", "550.00", "CRDT")]) };
    const store = {
      loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })),
      loadMatchContext: vi.fn(async () => ({ ibans: [], names: [], ownIban: "IT00ACC" })),
      loadPairRows: vi.fn(async () => [{ id: "o1", accountId: "checking", bookedOn: "2026-11-12" as const, amountCents: -55000, text: "Bonifico", iban: "IT00ACC" }]),
    };
    const plan = await planSync({ ...target, syncFrom: "2026-11-10" }, client, store);
    expect(plan.decisions[0]).toMatchObject({ type: "insert", pairWith: { transactionId: "o1", accountId: "checking" } });
    expect(store.loadPairRows).toHaveBeenCalledWith(expect.objectContaining({ accountId: "acc1" }), "2026-11-08");
  });
});

describe("planSync re-matching", () => {
  it("merges stored bank rows into expectations not taken by the new movements", async () => {
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => []) };
    const due = { id: "d1", bookedOn: "2026-11-03" as const, amountCents: 220000, description: "Stipendio", fromRule: true, bankRef: null, counterpartId: null, schedule: "due" as const, categoryId: "salary" };
    const store = {
      loadExisting: vi.fn(async () => ({ candidates: [due], reviewRefs: [] })),
      loadLooseRows: vi.fn(async () => [{ id: "row", movement: { ref: "b", bookedOn: "2026-11-02" as const, amountCents: 246959, description: "Emolumenti", counterpartyIban: null }, categoryId: "salary" }]),
    };
    const plan = await planSync({ ...target, syncFrom: "2026-11-01", lastSyncedAt: new Date("2026-11-18T06:00:00Z") }, client, store);
    expect(plan.merges).toMatchObject([{ rowId: "row", transactionIds: ["d1"] }]);
    expect(store.loadLooseRows).toHaveBeenCalledWith("acc1", "2026-11-01");
  });
});

describe("planRematch", () => {
  it("re-matches stored rows of the last weeks without reading the bank", async () => {
    const due = { id: "d1", bookedOn: "2026-12-03" as const, amountCents: 220000, description: "Stipendio", fromRule: true, bankRef: null, counterpartId: null, schedule: "due" as const, categoryId: "salary" };
    const store = {
      loadExisting: vi.fn(async () => ({ candidates: [due], reviewRefs: [] })),
      loadLooseRows: vi.fn(async () => [{ id: "row", movement: { ref: "b", bookedOn: "2026-12-02" as const, amountCents: 246959, description: "Emolumenti", counterpartyIban: null }, categoryId: "salary" }]),
    };
    const plan = await planRematch(target, store, "2026-12-04");
    expect(plan.merges).toMatchObject([{ rowId: "row", source: "row", transactionIds: ["d1"] }]);
    expect(store.loadLooseRows).toHaveBeenCalledWith("acc1", "2026-10-30");
    expect(await planRematch(target, { loadExisting: store.loadExisting }, "2026-12-04")).toEqual({ merges: [], virtuals: {} });
  });

  it("merges a stored fee movement into the fee row of a reconciled payment (#160)", async () => {
    const payment = { id: "p1", bookedOn: "2026-12-03" as const, amountCents: -4646, description: "Tasse", fromRule: true, bankRef: "b1", counterpartId: null };
    const store = {
      loadExisting: vi.fn(async () => ({ candidates: [payment], reviewRefs: [], fees: [{ id: "f1", parentId: "p1", bookedOn: "2026-12-03" as const, amountCents: -90, bankRef: null }] })),
      loadLooseRows: vi.fn(async () => [{ id: "row", movement: { ref: "b2", bookedOn: "2026-12-04" as const, amountCents: -90, description: "Commissioni", counterpartyIban: null }, categoryId: null }]),
    };
    expect((await planRematch(target, store, "2026-12-09")).merges).toMatchObject([{ rowId: "row", transactionIds: ["f1"] }]);
  });
});

describe("planSync fees", () => {
  it("reconciles the bank's fee movement with the fee row of the payment matched in the same sync (#160)", async () => {
    const tx = (id: string, amount: string, info: string) => ({ entry_reference: id, booking_date: "2026-12-04", credit_debit_indicator: "DBIT", transaction_amount: { amount, currency: "EUR" }, remittance_information: [info] });
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => [tx("b1", "46.46", "Agenzia Entrate"), tx("b2", "0.90", "Commissioni")]) };
    const payment = { id: "p1", bookedOn: "2026-12-03" as const, amountCents: -4646, description: "Agenzia Entrate", fromRule: true, bankRef: null, counterpartId: null };
    const store = { loadExisting: vi.fn(async () => ({ candidates: [payment], reviewRefs: [], fees: [{ id: "f1", parentId: "p1", bookedOn: "2026-12-03" as const, amountCents: -90, bankRef: null }] })) };
    const plan = await planSync({ ...target, syncFrom: "2026-12-01", lastSyncedAt: new Date("2026-12-05T06:00:00Z") }, client as never, store);
    expect(plan.decisions.map((d) => (d.type === "reconcile" ? d.transactionIds : d.type))).toEqual([["p1"], ["f1"]]);
  });
});

describe("matchContext", () => {
  it("builds IBAN map, stop words and category lookup", () => {
    const ctx = matchContext(
      { ibans: [["IT1", "a"]], names: ["Mario Rossi"] },
      { matches: [{ key: "emolumenti acme", direction: 1, categoryId: "c1" }], categories: [{ id: "c1", kind: "income" } as never] },
    );
    expect(ctx.accountByIban?.get("IT1")).toBe("a");
    expect(ctx.stopWords?.has("rossi")).toBe(true);
    expect(matchContext(null, null)).toEqual({ accountByIban: undefined, stopWords: undefined, categoryOf: undefined });
  });

  it("carries the rejected pairs (#146)", () => {
    expect(matchContext({ ibans: [], names: [], rejected: ["k"] }, null).rejected?.has("k")).toBe(true);
  });
});

describe("enterReviews", () => {
  it("stores uncertain movements as new, leaving the other decisions alone (#146)", () => {
    const m = { ref: "r", bookedOn: "2026-12-03", amountCents: -100, description: "x", counterpartyIban: null };
    expect(enterReviews([{ type: "review", movement: m, reason: "ambiguous", candidateId: null }, { type: "skip", movement: m }])).toEqual([
      { type: "insert", movement: m },
      { type: "skip", movement: m },
    ]);
  });
});

describe("planSync window", () => {
  it("drops movements older than the requested day, even after the chosen one", async () => {
    // Already synced: the bank is asked from lastSyncedAt minus the overlap, but returns older ones too.
    const client = {
      getBalances: vi.fn(async () => []),
      getTransactions: vi.fn(async () => [txn("stale", "2026-11-06", "5.00"), txn("fresh", "2026-11-17", "20.00")]),
    };
    const store = { loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })) };
    const plan = await planSync({ ...target, syncFrom: "2026-11-05", lastSyncedAt: new Date("2026-11-24T07:00:00Z") }, client, store);
    expect(plan.from).toBe("2026-11-17");
    expect(plan.decisions.map((d) => d.movement.ref)).toEqual(["fresh"]);
  });
});

describe("syncBankAccount", () => {
  it("matches the bank's movements and stores balance and outcome", async () => {
    const client = {
      getBalances: vi.fn(async () => [{ balance_amount: { currency: "EUR", amount: "950.00" }, balance_type: "CLBD", reference_date: "2026-11-18" }]),
      getTransactions: vi.fn(async () => [
        txn("old", "2025-12-30", "5.00"),
        txn("b", "2026-11-12", "20.00"),
        txn("a", "2026-11-10", "50.00"),
        txn("c", "2026-11-13", "8.00"),
      ]),
    };
    const store: SyncStore = {
      loadExisting: vi.fn(async () => ({
        candidates: [{ id: "t1", bookedOn: "2026-11-09", amountCents: -5000, description: "Bolletta", fromRule: true, bankRef: null, counterpartId: null }],
        reviewRefs: ["c"],
      })),
      apply: vi.fn(async () => {}),
      saveStatus: vi.fn(async () => {}),
    };

    const counts = await syncBankAccount({ ...target, openingDate: "2026-01-01" }, client, store, now);

    expect(client.getTransactions).toHaveBeenCalledWith("u1", "2026-10-19");
    expect(store.loadExisting).toHaveBeenCalledWith("acc1", "2026-10-14");
    const decisions = vi.mocked(store.apply).mock.calls[0][1];
    // Movements before the opening date are dropped; the rest run oldest first.
    expect(decisions.map((d) => [d.type, d.movement.ref])).toEqual([
      ["reconcile", "a"],
      ["insert", "b"],
      ["skip", "c"],
    ]);
    expect(counts).toEqual({ inserted: 1, reconciled: 1, review: 0, skipped: 1, merged: 0, from: "2026-10-19", fetched: 4, balances: 1, balanceTypes: ["CLBD"], pending: 0 });
    expect(store.saveStatus).toHaveBeenCalledWith("ba1", { syncedAt: now, balance: { cents: 95000, date: "2026-11-18" }, available: null, pending: [], ledger: { offsetCents: 0, entries: [] }, error: null });
  });
});

describe("syncBankAccount category matches", () => {
  it("asks for matches only when something is inserted and applies them", async () => {
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => [txn("x", "2026-11-12", "30.00")]) };
    const store: SyncStore = {
      loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })),
      loadCategoryHints: vi.fn(async () => ({
        matches: [{ key: "mov x", direction: -1 as const, categoryId: "cat1" }],
        categories: [{ id: "cat1", name: "Varie", kind: "expense" as const, icon: null, colorIndex: 1 as const, archived: false }],
      })),
      apply: vi.fn(async () => {}),
      saveStatus: vi.fn(async () => {}),
    };
    await syncBankAccount(target, client, store, now);
    expect(store.loadCategoryHints).toHaveBeenCalledWith(target);
    expect(vi.mocked(store.apply).mock.calls[0][1][0]).toMatchObject({ type: "insert", categoryId: "cat1" });
  });
});

describe("syncBankAccount inference", () => {
  const bare = (date: string, amount: string): TransactionResource => ({ booking_date: date, transaction_amount: { currency: "EUR", amount }, credit_debit_indicator: "DBIT", status: "BOOK" });
  const categories = [{ id: "auto", name: "Auto", kind: "expense" as const, icon: null, colorIndex: 1 as const, archived: false }];

  it("loads history for the amounts of detail-less movements and infers them", async () => {
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => [bare("2026-11-12", "1.60"), bare("2026-11-12", "10.00")]) };
    const store: SyncStore = {
      loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })),
      loadCategoryHints: vi.fn(async () => ({ matches: [], categories })),
      loadInferenceHistory: vi.fn(async () => [
        { bookedOn: "2026-11-01" as const, amountCents: -160, description: "Autostrada", categoryId: "auto" },
        { bookedOn: "2026-11-05" as const, amountCents: -160, description: "Autostrada", categoryId: "auto" },
      ]),
      apply: vi.fn(async () => {}),
      saveStatus: vi.fn(async () => {}),
    };
    await syncBankAccount(target, client, store, now);
    expect(store.loadInferenceHistory).toHaveBeenCalledWith("acc1", [-160, -1000], "2025-10-19");
    const decisions = vi.mocked(store.apply).mock.calls[0][1];
    expect(decisions.find((d) => d.movement.amountCents === -160)).toMatchObject({ type: "insert", categoryId: "auto", inferred: { description: "Autostrada", count: 2 } });
    expect(decisions.find((d) => d.movement.amountCents === -1000)).not.toHaveProperty("inferred");
  });

  it("skips the history when every new movement has a real description", async () => {
    const client = { getBalances: vi.fn(async () => []), getTransactions: vi.fn(async () => [txn("x", "2026-11-12", "30.00")]) };
    const store: SyncStore = {
      loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })),
      loadCategoryHints: vi.fn(async () => ({ matches: [], categories })),
      loadInferenceHistory: vi.fn(async () => []),
      apply: vi.fn(async () => {}),
      saveStatus: vi.fn(async () => {}),
    };
    await syncBankAccount(target, client, store, now);
    expect(store.loadInferenceHistory).not.toHaveBeenCalled();
  });
});

describe("syncBankAccount execution dates", () => {
  const bare = (date: string, amount: string): TransactionResource => ({ booking_date: date, transaction_amount: { currency: "EUR", amount }, credit_debit_indicator: "DBIT", status: "BOOK" });
  // Trade Republic: a single balance (available), no pending items, no references.
  const available = (amount: string) => [{ balance_amount: { currency: "EUR", amount }, balance_type: "OTHR" }];

  it("records a payment seen only in the available balance and dates it when the bank books it", async () => {
    let monetio = 8399;
    const store: SyncStore = {
      loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })),
      apply: vi.fn(async (_t, decisions) => {
        for (const d of decisions) if (d.type === "insert") monetio += d.movement.amountCents;
      }),
      loadBookedBalance: vi.fn(async () => monetio),
      saveStatus: vi.fn(async () => {}),
    };
    const synced = { ...target, lastSyncedAt: new Date("2026-11-26T22:00:00Z") };

    // 27/11 08:00: the toll is out of the available balance, nothing booked yet.
    await syncBankAccount(synced, { getBalances: vi.fn(async () => available("82.39")), getTransactions: vi.fn(async () => []) }, store, new Date("2026-11-27T07:08:00Z"));
    const first = vi.mocked(store.saveStatus).mock.calls[0][1].ledger!;
    expect(first).toEqual({ offsetCents: 0, entries: [{ on: "2026-11-27", amountCents: -160 }] });

    // 28/11 08:00: the bank books it on the 28th.
    await syncBankAccount(
      { ...synced, pendingLedger: first },
      { getBalances: vi.fn(async () => available("82.39")), getTransactions: vi.fn(async () => [bare("2026-11-28", "1.60")]) },
      store,
      new Date("2026-11-28T07:08:00Z"),
    );
    expect(vi.mocked(store.apply).mock.calls[1][1][0]).toMatchObject({ type: "insert", executedOn: "2026-11-27" });
    expect(vi.mocked(store.saveStatus).mock.calls[1][1].ledger).toEqual({ offsetCents: 0, entries: [] });
  });

  it("uses the bank's booked balance for the gap when it offers one", async () => {
    const store: SyncStore = {
      loadExisting: vi.fn(async () => ({ candidates: [], reviewRefs: [] })),
      apply: vi.fn(async () => {}),
      loadBookedBalance: vi.fn(async () => 0),
      saveStatus: vi.fn(async () => {}),
    };
    const balances = [
      { balance_amount: { currency: "EUR", amount: "100.00" }, balance_type: "CLBD" },
      { balance_amount: { currency: "EUR", amount: "90.00" }, balance_type: "ITAV" },
    ];
    await syncBankAccount(target, { getBalances: vi.fn(async () => balances), getTransactions: vi.fn(async () => []) }, store, now);
    expect(store.loadBookedBalance).not.toHaveBeenCalled();
    expect(vi.mocked(store.saveStatus).mock.calls[0][1].ledger).toEqual({ offsetCents: 0, entries: [{ on: "2026-11-18", amountCents: -1000 }] });
  });
});

describe("countDecisions", () => {
  it("counts by type", () => {
    const m = { ref: "r", bookedOn: "2026-11-01", amountCents: 1, description: "", counterpartyIban: null } as const;
    expect(countDecisions([{ type: "review", movement: m, reason: "ambiguous", candidateId: null }])).toEqual({
      inserted: 0,
      reconciled: 0,
      review: 1,
      skipped: 0,
    });
  });
});

import { describe, expect, it } from "vitest";
import type { BankMovement } from "../sync/normalize";
import { buildProfiles } from "./profiles";
import { buildProposals, MAX_OPTIONS } from "./proposals";
import type { LooseRow } from "./rematch";
import { type Candidate, rejectionKey } from "./types";

const mv = (over: Partial<BankMovement>): BankMovement => ({ ref: "b1", bookedOn: "2026-12-03", amountCents: -130250, description: "Bonifico BEN Cointestato", counterpartyIban: null, ...over });
const row = (over: Partial<LooseRow> = {}): LooseRow => ({ id: "row1", movement: mv({}), categoryId: null, ...over });
const cand = (over: Partial<Candidate>): Candidate => ({ id: "c", bookedOn: "2026-12-03", amountCents: -80000, description: "Quota", fromRule: true, bankRef: null, counterpartId: "joint", schedule: "auto", ...over });
const joint = [cand({ id: "fixed", amountCents: -80000 }), cand({ id: "loan", amountCents: -26950 }), cand({ id: "share", amountCents: -23300 })];

describe("buildProposals", () => {
  it("offers the cumulative payment the engine found, as sure", () => {
    const [p] = buildProposals([row()], joint, {});
    expect(p.options[0]).toMatchObject({ ids: ["fixed", "loan", "share"], sure: true, amountCents: -130250 });
  });

  it("lists close expectations by score when unsure, at most MAX_OPTIONS", () => {
    const many = [cand({ id: "a", amountCents: -24000 }), cand({ id: "b", amountCents: -26000 }), cand({ id: "c", amountCents: -27000 }), cand({ id: "d", amountCents: -24500 })];
    const [p] = buildProposals([row({ movement: mv({ amountCents: -25000, description: "Bonifico" }) })], many, {});
    expect(p.options).toHaveLength(MAX_OPTIONS);
    expect(p.options.every((o) => !o.sure)).toBe(true);
  });

  it("leaves out rejected pairs, rows with nothing plausible, and the loose rows themselves", () => {
    const one = [cand({ id: "x", amountCents: -25000 })];
    const r = row({ movement: mv({ amountCents: -25000 }) });
    expect(buildProposals([r], one, { rejected: new Set([rejectionKey("b1", "x")]) })).toEqual([]);
    expect(buildProposals([row({ movement: mv({ amountCents: -999999 }) })], one, {})).toEqual([]);
    expect(buildProposals([r], [cand({ id: "row1", amountCents: -25000 })], {})).toEqual([]);
  });

  it("does not offer an expectation the engine gives surely to another movement", () => {
    const exp = [cand({ id: "x", amountCents: -25000 })];
    const rows = [row({ id: "r1", movement: mv({ ref: "b1", amountCents: -25000 }) }), row({ id: "r2", movement: mv({ ref: "b2", amountCents: -24000, bookedOn: "2026-12-04" }) })];
    const out = buildProposals(rows, exp, {});
    expect(out.map((p) => [p.row.id, p.options.map((o) => o.ids.join())])).toEqual([["r1", ["x"]]]);
  });

  it("tells the learned habit behind a proposal (#145)", () => {
    const profiles = buildProfiles([
      { ruleRef: "r:sav", amountCents: -25000, bankOn: "2026-10-03", occurrenceOn: "2026-10-03", bankDescription: "Risparmi investime", counterpartyIban: null },
      { ruleRef: "r:sav", amountCents: -20000, bankOn: "2026-11-03", occurrenceOn: "2026-11-03", bankDescription: "Risparmi investime", counterpartyIban: null },
    ]);
    const [p] = buildProposals([row({ movement: mv({ amountCents: -25000, description: "Bonifico Risparmi investime" }) })], [cand({ id: "sav", amountCents: -20000, ruleRef: "r:sav", counterpartId: "savings" })], { profiles });
    expect(p.options[0]).toMatchObject({ ids: ["sav"], learned: { samples: 2, minCents: -25000, maxCents: -20000 } });
    expect(p.options[0].reasons).toContain("history");
  });
});

import { describe, expect, it } from "vitest";
import { ALL_SERIES, selectedSeries, visibleAccounts } from "./account-filter";

const accounts = [
  { id: "a", name: "Conto A" },
  { id: "b", name: "Conto B" },
  { id: "c", name: "Conto C" },
];

describe("visibleAccounts", () => {
  it("returns every account for the all selection", () => {
    expect(visibleAccounts(accounts, [])).toEqual(accounts);
  });

  it("returns only the selected accounts", () => {
    expect(visibleAccounts(accounts, ["c", "a"])).toEqual([accounts[0], accounts[2]]);
  });

  it("falls back to all for unknown ids", () => {
    expect(visibleAccounts(accounts, ["zzz"])).toEqual(accounts);
  });
});

describe("selectedSeries", () => {
  const point = (v: number, m = 0) => ({ label: "gen", valueCents: v, projected: true, ...(m ? { lowCents: v - m, highCents: v + m } : {}) });
  const series = [
    { id: ALL_SERIES, name: "tutti i conti", points: [{ label: "dic", valueCents: 600 }, point(700, 30)] },
    { id: "a", name: "Conto A", points: [{ label: "dic", valueCents: 100 }, point(150, 10)] },
    { id: "b", name: "Conto B", points: [{ label: "dic", valueCents: 200 }, point(250)] },
    { id: "c", name: "Conto C", points: [{ label: "dic", valueCents: 300 }, point(300, 20)] },
  ];

  it("uses the server series for all or a single account", () => {
    expect(selectedSeries(series, [])).toBe(series[0]);
    expect(selectedSeries(series, ["b"])).toBe(series[2]);
    expect(selectedSeries(series, ["zzz"])).toBe(series[0]);
  });

  it("sums values and bands of several accounts", () => {
    const s = selectedSeries(series, ["a", "b"])!;
    expect(s.name).toBe("Conto A + Conto B");
    expect(s.points).toEqual([
      { label: "dic", valueCents: 300 },
      { label: "gen", valueCents: 400, projected: true, lowCents: 390, highCents: 410 },
    ]);
  });
});

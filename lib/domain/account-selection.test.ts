import { describe, expect, it } from "vitest";
import { filterByAccount, inSelection, isAllAccounts, normalizeSelection, selectionParam, toggleAccount } from "./account-selection";

const all = ["a", "b", "c"];

describe("account selection", () => {
  it("normalises to known ids in account order", () => {
    expect(normalizeSelection(["c", "x", "a", "a"], all)).toEqual(["a", "c"]);
  });

  it("collapses every account to all", () => {
    expect(normalizeSelection(["a", "b", "c"], all)).toEqual([]);
  });

  it("reads single and repeated params", () => {
    expect(selectionParam("b", all)).toEqual(["b"]);
    expect(selectionParam(["c", " a "], all)).toEqual(["a", "c"]);
    expect(selectionParam(undefined, all)).toEqual([]);
    expect(selectionParam(["", "zzz"], all)).toEqual([]);
    expect(selectionParam(["b", "b", "zzz"])).toEqual(["b", "zzz"]);
  });

  it("matches accounts against the selection", () => {
    expect(isAllAccounts([])).toBe(true);
    expect(inSelection([], "a")).toBe(true);
    expect(inSelection(["b"], "a")).toBe(false);
    const items = [{ accountId: "a" }, { accountId: "b" }];
    expect(filterByAccount(items, [])).toEqual(items);
    expect(filterByAccount(items, ["b"])).toEqual([{ accountId: "b" }]);
  });

  it("toggles chips", () => {
    expect(toggleAccount([], "b", all)).toEqual(["b"]);
    expect(toggleAccount(["b"], "a", all)).toEqual(["a", "b"]);
    expect(toggleAccount(["a", "b"], "b", all)).toEqual(["a"]);
    expect(toggleAccount(["a"], "a", all)).toEqual([]);
    expect(toggleAccount(["a", "b"], "c", all)).toEqual([]);
  });
});

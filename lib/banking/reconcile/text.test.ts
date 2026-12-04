import { describe, expect, it } from "vitest";
import { keyTokens, nameStopWords, sharedTokens } from "./text";

describe("reconcile text", () => {
  it("keeps informative words only", () => {
    expect(keyTokens("Quota finanziamento auto 2026")).toEqual(["finanziamento"]);
    expect(keyTokens("Risparmi Mario", new Set(["mario"]))).toEqual(["risparmi"]);
  });

  it("finds rule words glued or truncated in the bank text", () => {
    expect(sharedTokens("BEN Mario RossiRisparmi investime", "Risparmi Mario", new Set(["mario"]))).toEqual(["risparmi"]);
    expect(sharedTokens("Emolumenti ACME", "Stipendio")).toEqual([]);
  });

  it("turns names into stop words", () => {
    expect([...nameStopWords(["Mario Rossi", "Anna"])]).toEqual(["mario", "rossi", "anna"]);
  });
});

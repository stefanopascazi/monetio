import { describe, expect, it } from "vitest";
import { REVIEW_REASON_LABEL } from "./reviews";

describe("REVIEW_REASON_LABEL", () => {
  it("labels every reason in Italian", () => {
    expect(Object.values(REVIEW_REASON_LABEL)).toEqual(["Importo diverso dal previsto", "Possibile doppione", "Più movimenti simili"]);
  });
});

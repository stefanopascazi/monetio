import { describe, expect, it } from "vitest";
import { daysLeft, daysLeftLabel } from "./trash";

describe("trash retention", () => {
  const now = new Date("2026-12-16T10:00:00Z");

  it("counts the whole days left out of 30", () => {
    expect(daysLeft("2026-12-16T09:00:00Z", now)).toBe(29);
    expect(daysLeft("2026-11-17T11:00:00Z", now)).toBe(1);
    expect(daysLeft("2026-11-16T11:00:00Z", now)).toBe(0);
    expect(daysLeft("2026-11-01T00:00:00Z", now)).toBe(0);
  });

  it("labels the time left", () => {
    expect(daysLeftLabel(0)).toBe("Ultimo giorno");
    expect(daysLeftLabel(1)).toBe("Ancora 1 giorno");
    expect(daysLeftLabel(12)).toBe("Ancora 12 giorni");
  });
});

import { describe, expect, it, vi } from "vitest";
import { recordCleanStop } from "./clean-stop.ts";

const STARTED = new Date("2026-12-09T06:22:57Z");

describe("recordCleanStop", () => {
  it("writes the start time of this process", async () => {
    const write = vi.fn(async () => {});
    const log = vi.fn();
    expect(await recordCleanStop(write, STARTED, log)).toBe(true);
    expect(write).toHaveBeenCalledWith(STARTED);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs a failure without throwing; a pending migration stays quiet", async () => {
    const log = vi.fn();
    expect(await recordCleanStop(vi.fn().mockRejectedValue(new Error("boom")), STARTED, log)).toBe(false);
    expect(log).toHaveBeenCalledWith("warn", "clean stop not recorded", { error: "boom" });
    log.mockClear();
    expect(await recordCleanStop(vi.fn().mockRejectedValue(Object.assign(new Error("x"), { code: "42P01" })), STARTED, log)).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });

  it("gives up after the timeout so the shutdown is not held", async () => {
    const log = vi.fn();
    const hung = vi.fn(() => new Promise<void>(() => {}));
    expect(await recordCleanStop(hung, STARTED, log, 10)).toBe(false);
    expect(log).toHaveBeenCalledWith("warn", "clean stop not recorded", { error: "timed out after 10 ms" });
  });
});

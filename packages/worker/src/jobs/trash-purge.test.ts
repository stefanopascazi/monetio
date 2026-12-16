import { describe, expect, it, vi } from "vitest";
import { createTrashPurgeJob } from "./trash-purge.ts";

const now = new Date("2026-12-31T03:00:00Z");
const ctx = () => ({ log: vi.fn(), signal: new AbortController().signal, now });

describe("createTrashPurgeJob", () => {
  it("empties items older than the retention", async () => {
    const store = { purge: vi.fn(async () => 2) };
    const c = ctx();
    await createTrashPurgeJob(store).run(c);
    expect(store.purge).toHaveBeenCalledWith(new Date(now.getTime() - 30 * 86_400_000));
    expect(c.log).toHaveBeenCalledWith("info", "trash purged", { purged: 2 });
  });

  it("stays quiet when there is nothing to purge", async () => {
    const c = ctx();
    await createTrashPurgeJob({ purge: async () => 0 }).run(c);
    expect(c.log).not.toHaveBeenCalled();
  });

  it("runs once a day", () => {
    const job = createTrashPurgeJob({ purge: async () => 0 });
    expect(job.isDue!(null, now)).toBe(true);
    expect(job.isDue!(new Date(now.getTime() - 23 * 3_600_000), now)).toBe(false);
  });
});

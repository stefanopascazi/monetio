import type { Sql } from "postgres";
import { describe, expect, it } from "vitest";
import { createJobs } from "./registry.ts";

const sql = (() => {}) as unknown as Sql;
const base = { databaseUrl: "postgres://u:p@h/db", tickMs: 30_000, heartbeatUrls: {}, sentryDsn: null, backup: null, push: null, bankKeys: null };
const vapid = { publicKey: "pub", privateKey: "priv", subject: "mailto:a@example.com" };

describe("createJobs", () => {
  it("registers the backup only when configured", () => {
    expect(createJobs(sql, base).map((j) => j.name)).toEqual(["db-ping", "notify-events", "advisor-purge", "job-runs-purge", "trash-purge", "integrity-check", "vps-metrics-rollup", "vps-alerts"]);
    expect(createJobs(sql, { ...base, backup: { remote: "r2:b", ageRecipient: "age1x" } }).map((j) => j.name)).toEqual(["db-ping", "backup", "backup-manual", "backup-list", "notify-events", "advisor-purge", "job-runs-purge", "trash-purge", "integrity-check", "vps-metrics-rollup", "vps-alerts"]);
  });

  it("registers push delivery only when VAPID keys are configured", () => {
    expect(createJobs(sql, { ...base, push: vapid }).map((j) => j.name)).toEqual(["db-ping", "push-deliver", "notify-events", "advisor-purge", "job-runs-purge", "trash-purge", "integrity-check", "vps-metrics-rollup", "vps-alerts"]);
  });

  it("registers bank sync only when the master key is configured", () => {
    expect(createJobs(sql, { ...base, bankKeys: Buffer.alloc(32) }).map((j) => j.name)).toContain("bank-sync");
    expect(createJobs(sql, base).map((j) => j.name)).not.toContain("bank-sync");
  });
});

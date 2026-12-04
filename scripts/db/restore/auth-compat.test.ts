import { describe, expect, it } from "vitest";
import { checkAuthTables, describeTables } from "./auth-compat.ts";
import type { CopyBlock } from "./toc.ts";

const block = (table: string, columns: string[], rows: number, schema = "auth"): CopyBlock => ({ schema, table, columns, rows });

describe("checkAuthTables", () => {
  const target = { users: ["id", "email"], custom_oauth_providers: ["id", "name"], sessions: ["id"] };

  it("accepts tables whose columns all exist in the target, extra target columns included", () => {
    const result = checkAuthTables([block("users", ["id"], 3)], target);
    expect(result).toEqual({ skipped: [], blocking: [], reasons: {} });
  });

  it("skips empty tables with columns the target lacks", () => {
    const result = checkAuthTables([block("custom_oauth_providers", ["id", "name", "client_auth_method"], 0)], target);
    expect(result.skipped).toEqual(["custom_oauth_providers"]);
    expect(result.blocking).toEqual([]);
    expect(result.reasons.custom_oauth_providers).toBe("colonne assenti: client_auth_method");
  });

  it("skips empty tables missing in the target", () => {
    const result = checkAuthTables([block("oauth_clients", ["id"], 0)], target);
    expect(result.skipped).toEqual(["oauth_clients"]);
    expect(result.reasons.oauth_clients).toBe("tabella assente");
  });

  it("blocks tables with rows when columns or the table are missing", () => {
    const result = checkAuthTables([block("users", ["id", "email", "phone"], 2), block("flow_state", ["id"], 1)], target);
    expect(result.blocking).toEqual(["users", "flow_state"]);
    expect(describeTables(result.blocking, result.reasons)).toBe("users (colonne assenti: phone, 2 righe); flow_state (tabella assente, 1 righe)");
  });

  it("ignores schemas other than auth", () => {
    expect(checkAuthTables([block("accounts", ["id", "x"], 5, "public")], target).blocking).toEqual([]);
  });
});

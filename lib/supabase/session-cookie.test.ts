import { describe, expect, it } from "vitest";
import { hasSessionCookie } from "./session-cookie";

describe("hasSessionCookie", () => {
  it("finds plain and chunked auth cookies", () => {
    expect(hasSessionCookie(["sb-abc-auth-token"])).toBe(true);
    expect(hasSessionCookie(["theme", "sb-abc-auth-token.0", "sb-abc-auth-token.1"])).toBe(true);
  });

  it("ignores other cookies", () => {
    expect(hasSessionCookie([])).toBe(false);
    expect(hasSessionCookie(["theme", "sb-abc-auth-token-code-verifier", "monetio-household"])).toBe(false);
  });
});

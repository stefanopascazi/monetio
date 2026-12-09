// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getClaims = vi.fn();
const createServerClient = vi.fn(() => ({ auth: { getClaims } }));
vi.mock("@supabase/ssr", () => ({ createServerClient }));
vi.mock("@/lib/supabase/env", () => ({ supabaseEnv: () => ({ url: "http://localhost:8000", key: "anon" }) }));

const { proxy } = await import("./proxy");

const request = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, { headers: cookie ? { cookie } : {} });

describe("proxy", () => {
  beforeEach(() => vi.clearAllMocks());

  it("redirects guests without a session cookie without building a Supabase client", async () => {
    const res = await proxy(request("/conti?x=1"));
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("lets guests reach public paths without building a Supabase client", async () => {
    const res = await proxy(request("/login"));
    expect(res.headers.get("location")).toBeNull();
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("verifies the session when the auth cookie is present", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1", email: "a@b.c" } } });
    const res = await proxy(request("/conti", "sb-localhost-auth-token=x"));
    expect(createServerClient).toHaveBeenCalledOnce();
    expect(res.headers.get("location")).toBeNull();
  });

  it("redirects when the cookie holds no valid session", async () => {
    getClaims.mockResolvedValue({ data: null });
    const res = await proxy(request("/conti", "sb-localhost-auth-token=stale"));
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  });
});

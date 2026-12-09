/** True when the request carries a Supabase auth cookie (`sb-<ref>-auth-token`, possibly chunked as `.0`, `.1`). */
export function hasSessionCookie(names: readonly string[]): boolean {
  return names.some((n) => /^sb-.+-auth-token(\.\d+)?$/.test(n));
}

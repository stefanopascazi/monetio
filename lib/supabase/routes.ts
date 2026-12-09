/** Paths reachable without a session. */
// /api/cron and /api/debug check their own bearer secret (the proxy matcher skips them, like the legal pages).
// /privacy and /terms-of-use are linked from the Enable Banking application and must stay reachable by its reviewers.
export const PUBLIC_PATHS = ["/login", "/auth", "/privacy", "/terms-of-use", "/api/cron", "/api/debug"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

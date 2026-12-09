import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// CI builds (e.g. Vercel) run with NODE_ENV=production, which loads React's production build
// where `act` does not exist and every Testing Library render fails. Tests always use "test".
// (Object.assign: NODE_ENV is typed read-only by @types/node / Next.)
Object.assign(process.env, { NODE_ENV: "test" });

const shared = {
  environment: "jsdom",
  globals: false,
  css: false,
  env: { NODE_ENV: "test" },
} as const;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@monetio/ui": new URL("./packages/ui/src/index.ts", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"),
      // Mirrors the `@/*` path in tsconfig.json.
      "@": new URL(".", import.meta.url).pathname.replace(/^\/(\w:)/, "$1").replace(/\/$/, ""),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: { ...shared, name: "ui", include: ["packages/ui/**/*.test.{ts,tsx}"], setupFiles: ["./vitest.setup.ts", "./packages/ui/vitest.setup.en.ts"] },
      },
      {
        extends: true,
        test: { ...shared, environment: "node", name: "worker", include: ["packages/worker/**/*.test.ts"], exclude: ["packages/worker/**/*.db.test.ts"] },
      },
      {
        extends: true,
        // SQL checks on the local stack only: npm run test:db opts in; skipped elsewhere, Vercel included.
        // Worker stores are tested next to their code: Vercel never sees packages/worker (.vercelignore).
        test: { ...shared, environment: "node", name: "db", include: ["supabase/tests/**/*.test.ts", "packages/worker/**/*.db.test.ts"] },
      },
      {
        extends: true,
        test: {
          ...shared,
          name: "app",
          include: ["app/**/*.test.{ts,tsx}", "lib/**/*.test.{ts,tsx}", "scripts/**/*.test.{ts,tsx}", "components/**/*.test.{ts,tsx}", "hooks/**/*.test.{ts,tsx}", "proxy.test.ts"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
    ],
  },
});

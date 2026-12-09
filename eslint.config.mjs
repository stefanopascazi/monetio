import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Links go through AppLink: automatic prefetch costs a server render per visible link (#158).
  {
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: ["components/common/AppLink.tsx", "**/*.test.tsx"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "next/link", message: "Use @/components/common/AppLink (no automatic prefetch)." }] }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated design-system artifact output.
    "packages/ui/dist-artifact/**",
    // Worker bundle output.
    "packages/worker/dist/**",
  ]),
]);

export default eslintConfig;

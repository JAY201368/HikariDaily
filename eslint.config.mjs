import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    files: ["src/server/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
    },
  },
  globalIgnores([
    ".next/**", ".next-e2e/**", "out/**", "coverage/**", "node_modules/**",
    "playwright-report/**", "test-results/**", "next-env.d.ts",
    "prototype/**", "temp/**", "docs/archive/**",
  ]),
  // T09 experiment sources verified against parameter-freeze.json or source-seal.json.
  globalIgnores([
    "scripts/interpretation-evaluation/baseline-contributions.ts",
    "scripts/interpretation-evaluation/frozen-baseline.ts",
    "scripts/interpretation-evaluation/replay_unseen_prose.ts",
    "scripts/interpretation-evaluation/run_ai.ts",
    "scripts/interpretation-evaluation/verify_legacy_geometry.ts",
  ], "Sealed T09 experiment sources"),
]);

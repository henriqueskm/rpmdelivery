import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated Playwright diagnostics are not application source.
    "playwright-report/**",
    "test-results/**",
    // The packaged printer program (npm run print:build) is generated.
    "tools/print-capture/dist/**",
    // Third-party library served as it came.
    "public/site/simulacao/vendor/**",
  ]),
]);

export default eslintConfig;

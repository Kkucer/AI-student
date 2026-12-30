import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  globalIgnores([".next/**", ".official-service/**", "out/**", ".venv-docling/**", ".pnpm-store/**", ".taste-skill/**", "next-env.d.ts"]),
]);

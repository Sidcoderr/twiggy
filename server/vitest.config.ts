import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: { SIM_STEP_SEC: "1", CONFIRMATION_TTL_SEC: "300", DATABASE_URL: "", PGLITE_DIR: "memory://", LLM_PRICE_IN_PER_M: "0", LLM_PRICE_OUT_PER_M: "0" },
  },
});

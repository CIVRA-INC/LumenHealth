import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/__tests__/**"],
      reporter: ["text"],
      thresholds: { lines: 60, functions: 60, branches: 60, statements: 60 },
    },
    env: {
      // @lumen/config requires these at import time; tests never talk to a
      // real API or issue real JWTs, so dummy values are fine.
      JWT_SECRET: "test-jwt-secret-do-not-use-in-production",
      INTERNAL_SERVICE_TOKEN: "test-internal-service-token",
    },
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: {
      JWT_SECRET: 'test-jwt-secret-do-not-use-in-production',
      INTERNAL_SERVICE_TOKEN: 'test-internal-service-token',
    },
  },
});

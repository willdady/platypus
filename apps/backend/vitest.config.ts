import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./src/test-setup.ts"],
    env: {
      ALLOWED_ORIGINS: "http://localhost:3000",
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/platypus",
      BETTER_AUTH_URL: "http://localhost:4001",
      FRONTEND_URL: "http://localhost:3000",
    },
    include: ["**/*.test.ts"],
    // why: PGlite suites replay every migration, CPU-bound, so 5s flakes under load
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // why: the .pg tests need a real Postgres; vitest.pg.config.ts runs them
    // why: compile-time-only type assertions, checked by tsc, not a runtime suite
    exclude: [
      "node_modules",
      "drizzle",
      "**/*.pg.test.ts",
      "src/db/transaction-types.test.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: ["node_modules/**", "drizzle/**", "**/*.test.ts", "scripts/**"],
    },
  },
});

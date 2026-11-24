import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false, // tests share one Postgres database
    env: {
      SMOKEMAP_DATABASE_URL:
        process.env.SMOKEMAP_TEST_DATABASE_URL ??
        "postgres://smokemap:smokemap@127.0.0.1:5432/smokemap_test",
      SMOKEMAP_ADMIN_TOKEN: "test-admin-token-0123456789abcdef",
      SMOKEMAP_SCHEDULER_ENABLED: "false",
    },
  },
});

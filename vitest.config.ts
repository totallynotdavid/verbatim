import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              // Jobs go to a queue nothing consumes. Tests run each job through the queue handler
              // themselves; the background consumer of verbatim-jobs would race them.
              queueProducers: { JOBS: { queueName: "verbatim-jobs-unconsumed" } },
              bindings: {
                SESSION_SECRET: "test-session-secret-test-session-secret",
                GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
                GOOGLE_CLIENT_SECRET: "test-google-secret",
                REPLICATE_API_TOKEN: "test-replicate-token",
                SCORING_CALLBACK_SECRET: "test-callback-secret",
                OPENPRONOUNCE_URL: "https://openpronounce.test",
                OPENPRONOUNCE_KEY: "test-modal-key",
                OPENPRONOUNCE_SECRET: "test-modal-secret",
                MIGRATIONS: await readD1Migrations("./drizzle"),
              },
            },
          }),
        ],
        test: {
          name: "worker",
          include: ["test/*.test.ts"],
          setupFiles: ["./test/setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        test: {
          name: "extension",
          include: ["test/extension/**/*.test.ts"],
          environment: "happy-dom",
        },
      },
    ],
  },
}));

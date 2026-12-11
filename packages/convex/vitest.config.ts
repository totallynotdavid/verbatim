import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Matches the Convex runtime that runs queries and mutations.
		environment: "edge-runtime",
		server: { deps: { inline: ["convex-test"] } },
	},
});

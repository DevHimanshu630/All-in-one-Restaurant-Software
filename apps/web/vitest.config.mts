import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["src/**/*.test.ts"],
    env: { NEXT_PUBLIC_API_URL: "http://localhost:4000" },
    coverage: {
      provider: "v8",
      // Unit tests cover the logic in lib; screens are covered by the browser tests.
      include: ["src/lib/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text-summary", "html", "json-summary"],
    },
  },
});

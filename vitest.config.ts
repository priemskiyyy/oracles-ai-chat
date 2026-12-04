import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["src/**/*.oracle.property.test.ts"],
    environment: "node",
    testTimeout: 180_000,
  },
});

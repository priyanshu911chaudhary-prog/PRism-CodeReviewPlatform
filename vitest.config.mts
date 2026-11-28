import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    hookTimeout: 180_000,
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/generated/**"],
    },
  },
});

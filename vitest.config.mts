import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // Each integration suite owns its PostgreSQL container and migration process.
    maxWorkers: 4,
    hookTimeout: 180_000,
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/generated/**"],
    },
  },
});

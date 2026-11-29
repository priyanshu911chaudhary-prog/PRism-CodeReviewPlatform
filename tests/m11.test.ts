import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test.each([
  "src/modules/payment/lib/subscription.ts",
  "src/modules/ai/lib/dispatch.ts",
])("%s is private to the server", (path) => {
  const source = readFileSync(path, "utf8");
  expect(source).toContain('import "server-only"');
  expect(source).not.toMatch(/^["']use server["']/m);
});

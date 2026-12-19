import { expect, test, vi } from "vitest";
import { getRepositories } from "../src/modules/github/lib/github";
vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: { NEXT_PUBLIC_DEMO_MODE: "true" } }));
vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/db", () => ({
  default: {
    repository: {
      findMany: ({ where }: { where?: { userId: string } }) =>
        [
          { userId: "one", githubId: 1, name: "first" },
          { userId: "two", githubId: 2, name: "second" },
        ].filter((row) => !where || row.userId === where.userId),
    },
  },
}));
test("each demo account sees only its own repository", async () => {
  for (const [user, expected] of [
    ["one", "first"],
    ["two", "second"],
  ]) {
    expect(
      (await getRepositories(1, 10, user)).map((repo) => repo.name),
    ).toEqual([expected]);
  }
});

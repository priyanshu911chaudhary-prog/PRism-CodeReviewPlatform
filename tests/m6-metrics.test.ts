import { beforeAll, afterAll, expect, test, vi } from "vitest";
import {
  createRepository,
  createUser,
  startDatabase,
} from "./helpers/postgres";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database?.stop();
});
test("M6 counts posted reviews and buckets contributions by UTC year and month", async () => {
  const { dashboardMetrics } =
    await import("../src/modules/dashboard/lib/metrics");
  const db = database.db;
  const user = await createUser(db);
  const repo = await createRepository(db, user.id);
  for (const status of ["FAILED", "POSTED"] as const)
    await db.review.create({
      data: {
        status,
        headSha: status,
        prNumber: 1,
        repositoryId: repo.id,
        review: "",
        prTitle: "",
        prUrl: "",
        createdAt: new Date("2025-12-25"),
      },
    });
  const calendar = vi.fn(async () => ({
    totalContributions: 88,
    weeks: [
      {
        contributionDays: [
          { date: "2024-12-25", contributionCount: 70 },
          { date: "2025-12-25", contributionCount: 18 },
        ],
      },
    ],
  }));
  const result = await dashboardMetrics(
    db,
    user.id,
    new Date("2026-01-15"),
    calendar,
    async () => ({ total: 1, dates: ["2025-12-01"] }),
  );
  expect(calendar).toHaveBeenCalledOnce();
  expect(result.totalReviews).toBe(1);
  expect(result.months.find((m) => m.name === "Dec")).toMatchObject({
    contributions: 18,
    prs: 1,
    reviews: 1,
  });
});

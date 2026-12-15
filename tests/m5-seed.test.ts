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
test("M5 seeds a migrated database deterministically and resets only the demo tenant", async () => {
  const { seedDemo } = await import("../prisma/seed.demo");
  const db = database.db;
  const outsider = await createRepository(db, (await createUser(db)).id);
  const rows = () => db.review.findMany({ orderBy: { id: "asc" } });
  await seedDemo(db, false);
  const first = await rows();
  expect(
    first.find((r) => r.pipeline === "graph" && r.githubReviewId)?.review,
  ).toContain("process.ts:54 (logic, high)");
  expect(first.some((r) => r.pipeline === "legacy" && r.githubCommentId)).toBe(
    true,
  );
  const usage = await db.repositoryReviewUsage.aggregate({
    where: { repository: { userId: "demo-user-1" } },
    _sum: { count: true },
  });
  expect(usage._sum.count).toBe(
    first.filter((r) => r.status === "DONE").length,
  );
  const { dashboardMetrics } =
    await import("../src/modules/dashboard/lib/metrics");
  const metrics = await dashboardMetrics(
    db,
    "demo-user-1",
    new Date("2026-11-01T00:00:00Z"),
    async () => ({ totalContributions: 0, weeks: [] }),
    async () => ({
      total: first.length,
      dates: first.map((r) => r.createdAt.toISOString()),
    }),
  );
  expect(metrics.months.reduce((sum, m) => sum + m.reviews, 0)).toBe(
    usage._sum.count,
  );
  expect(metrics.totalRepos).toBeGreaterThan(0);
  const { verifyPassword } = await import("better-auth/crypto");
  const account = await db.account.findFirstOrThrow({
    where: { userId: "demo-user-1" },
  });
  expect(
    await verifyPassword({ hash: account.password!, password: "Demo@123" }),
  ).toBe(true);
  await seedDemo(db, false);
  expect(await rows()).toEqual(first);
  const extra = await createRepository(db, "demo-user-1");
  await seedDemo(db, true);
  expect(await rows()).toEqual(first);
  expect(
    await db.repository.findUnique({ where: { id: extra.id } }),
  ).toBeNull();
  expect(
    await db.repository.findUnique({ where: { id: outsider.id } }),
  ).toEqual(outsider);
}, 30000);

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
  expect(first.length).toBeGreaterThan(0);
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

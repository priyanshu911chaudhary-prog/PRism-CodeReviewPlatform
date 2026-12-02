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
test("M2 retains failed hooks and connections added during bulk disconnect", async () => {
  const { disconnectBatch } =
    await import("../src/modules/settings/lib/disconnect");
  const db = database.db;
  const user = await createUser(db);
  const repos = await Promise.all(
    Array.from({ length: 8 }, () => createRepository(db, user.id)),
  );
  for (const [i, r] of repos.entries())
    await db.repository.update({
      where: { id: r.id },
      data: { githubHookId: BigInt(i + 1) },
    });
  await db.userUsage.create({
    data: { userId: user.id, repositoriesCount: 8 },
  });
  let active = 0,
    peak = 0;
  const remove = vi.fn(async (_owner: string, _name: string, id: number) => {
    peak = Math.max(peak, ++active);
    try {
      if (id === 1) {
        await createRepository(db, user.id);
        throw Error("GitHub unavailable");
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      active--;
    }
  });
  const result = await disconnectBatch(db, user.id, remove);
  expect(result.failed).toBe(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(await db.repository.count()).toBe(2);
  expect(
    await db.repository.findUnique({ where: { id: repos[0].id } }),
  ).toBeTruthy();
});

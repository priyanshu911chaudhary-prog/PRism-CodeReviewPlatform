import { beforeAll, afterAll, expect, test, vi } from "vitest";
import { createUser, startDatabase } from "./helpers/postgres";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database?.stop();
});
test("H12 persists GitHub's canonical identity and hook once across retries", async () => {
  const { connect, disconnect } =
    await import("../src/modules/repository/lib/connections");
  const db = database.db;
  const user = await createUser(db);
  const remote = {
    repository: async () => ({
      id: 12,
      owner: { login: "Canonical" },
      name: "Project",
      html_url: "https://github.com/Canonical/Project",
    }),
    hook: vi.fn(async () => 123),
  };
  await expect(
    connect(db, user.id, "redirect", "old", 11, remote),
  ).rejects.toThrow();
  expect(remote.hook).not.toHaveBeenCalled();
  await Promise.all(
    [1, 2].map(() => connect(db, user.id, "redirect", "old", 12, remote)),
  );
  expect(remote.hook).toHaveBeenCalledOnce();
  expect(await db.queueOutbox.findMany()).toMatchObject([
    {
      job: "index-repo",
      targetId: (await db.repository.findFirstOrThrow()).id,
    },
  ]);
  expect(await db.repository.findMany()).toMatchObject([
    {
      githubId: BigInt(12),
      githubHookId: BigInt(123),
      fullName: "Canonical/Project",
    },
  ]);
  expect((await db.userUsage.findFirstOrThrow()).repositoriesCount).toBe(1);
  const remove = vi.fn(async () => {});
  await disconnect(
    db,
    user.id,
    (await db.repository.findFirstOrThrow()).id,
    remove,
  );
  expect(remove).toHaveBeenCalledWith("Canonical", "Project", 123);
  expect((await db.userUsage.findFirstOrThrow()).repositoriesCount).toBe(0);
});

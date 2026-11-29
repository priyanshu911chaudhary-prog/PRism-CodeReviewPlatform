import { afterAll, beforeAll, expect, test } from "vitest";
import { createRepository, createUser, startDatabase } from "./helpers/postgres";

let database: Awaited<ReturnType<typeof startDatabase>>;

beforeAll(async () => {
  database = await startDatabase();
});

afterAll(async () => {
  await database?.stop();
});

test("deleting a user removes their repositories and preserves another user's connection", async () => {
  const { db } = database;
  const owner = await createUser(db);
  const peer = await createUser(db);
  const removed = await createRepository(db, owner.id);
  const retained = await createRepository(db, peer.id);

  await db.user.delete({ where: { id: owner.id } });
  expect(await db.repository.findUnique({ where: { id: removed.id } })).toBeNull();
  expect(await db.repository.findUnique({ where: { id: retained.id } })).toMatchObject({ userId: peer.id });
});

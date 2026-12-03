import { afterAll, beforeAll, test, expect, vi } from "vitest";
import {
  startDatabase,
  createUser,
  createRepository,
} from "./helpers/postgres";
import { writeFileBatches } from "../src/modules/ai/lib/index-batches";
import { walkTree } from "../src/modules/github/lib/index-tree";
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => database?.stop());
test("M1 resumes an interrupted upsert without re-embedding a committed batch", async () => {
  const db = database.db;
  const repo = await createRepository(db, (await createUser(db)).id);
  const snap = await db.indexSnapshot.create({
    data: { repositoryId: repo.id, sha: "sha" },
  });
  const entry = {
    path: "deep.py",
    type: "blob",
    mode: "100644",
    sha: "blob",
    size: 82000,
  };
  const source = vi.fn(async () => Buffer.from("x".repeat(82000)));
  const embed = vi.fn(async () => [1]);
  let calls = 0;
  const upsert = vi.fn(async () => {
    if (++calls === 2) throw Error("crash after remote write");
  });
  const run = () =>
    writeFileBatches(db, snap, entry, source, 100000, { embed, upsert });
  await expect(run()).rejects.toThrow("crash");
  const before = embed.mock.calls.length;
  await run();
  expect(before).toBe(32);
  expect(embed).toHaveBeenCalledTimes(37);
  expect((await db.indexFile.findFirstOrThrow()).done).toBe(true);
  await run();
  expect(source).toHaveBeenCalledTimes(2);
});
test("M1 traverses shallow trees when the recursive Git response was truncated", async () => {
  const tree = vi.fn(async (sha: string, recursive: boolean) =>
    recursive
      ? { truncated: true, tree: [{ path: "partial" }] }
      : sha === "root"
        ? {
            truncated: false,
            tree: [{ path: "sub", type: "tree", sha: "dir" }],
          }
        : {
            truncated: false,
            tree: [{ path: "f.ts", type: "blob", sha: "blob" }],
          },
  );
  const paths = [];
  for await (const entry of walkTree("root", tree)) paths.push(entry.path);
  expect(paths).toEqual(["sub/f.ts"]);
  expect(tree.mock.calls).toEqual([
    ["root", true],
    ["root", false],
    ["dir", false],
  ]);
});

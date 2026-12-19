import { createHash, createHmac, randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, test, vi } from "vitest";
import {
  startDatabase,
  createUser,
  createRepository,
} from "./helpers/postgres";
import {
  buildSnapshot,
  readyContext,
  deleteSnapshot,
  type VectorStore,
} from "../src/modules/ai/lib/index-lifetime";
import { type Vector, namespace } from "../src/modules/ai/lib/index-batches";
import { purgeExpired } from "../src/lib/queue/retention";
import { acceptPush } from "../src/modules/github/lib/push";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => database?.stop());
class Fake implements VectorStore {
  records = new Map<string, Map<string, Vector>>();
  embed = vi.fn(async (text: string) => [text.length]);
  async count(ns: string) {
    return this.records.get(ns)?.size ?? 0;
  }
  async upsert(ns: string, values: Vector[]) {
    const map = this.records.get(ns) ?? new Map();
    for (const v of values) map.set(v.id, v);
    this.records.set(ns, map);
  }
  async fetch(ns: string, ids: string[]) {
    return ids.flatMap((id) => this.records.get(ns)?.get(id) ?? []);
  }
  async remove(ns: string, ids: string[]) {
    for (const id of ids) this.records.get(ns)?.delete(id);
  }
  async drop(ns: string) {
    this.records.delete(ns);
  }
  async query(ns: string, id: string, sha: string) {
    return [...(this.records.get(ns)?.values() ?? [])]
      .filter((v) => v.metadata.repoId === id && v.metadata.commitSha === sha)
      .map((v) => v.metadata.snippet);
  }
}
function source(sha: string, files: Record<string, string>) {
  const hash = (text: string) => createHash("sha1").update(text).digest("hex");
  const values = new Map(Object.values(files).map((s) => [hash(s), s]));
  const blob = vi.fn(async (key: string) => Buffer.from(values.get(key)!));
  return {
    sha,
    blob,
    async *entries() {
      for (const [path, text] of Object.entries(files))
        yield {
          type: "blob",
          mode: "100644",
          size: Buffer.byteLength(text),
          path,
          sha: hash(text),
        };
    },
  };
}
test("H4 counts filtered paths, switches complete snapshots, copies unchanged embeddings and isolates reused names", async () => {
  const db = database.db,
    store = new Fake();
  const repo = await createRepository(db, (await createUser(db)).id);
  const query = (id: string) =>
    readyContext(db, id, (s) => store.query(namespace(s), id, s.sha));
  const build = (s: ReturnType<typeof source>) =>
    db.$transaction((tx) => buildSnapshot(db, tx, repo.id, s, 1024, store), {
      timeout: 30000,
    });
  const forbidden = "DENIED_PRIVATE_BYTES";
  const secret = "const token='ghp_" + "A1b2".repeat(9) + "';";
  const skipped = Object.fromEntries(
    [
      ".env",
      ".env.local",
      "x.pem",
      "x.key",
      "id_rsa",
      "credentials.ts",
      "secrets/x.ts",
      "package-lock.json",
      "logo.png",
      "x.bin",
      "app.min.js",
      "generated/x.ts",
      "node_modules/x.ts",
      "dist/x.ts",
      "build/x.ts",
      ".next/x.ts",
      "vendor/x.ts",
      "yarn.lock",
    ].map((p) => [p, forbidden]),
  );
  const initial = source("a", {
    ...skipped,
    "config.ts": secret,
    "a.ts": "export const allowed=123;",
  });
  expect(await query(repo.id)).toBeNull();
  await build(initial);
  expect(Object.keys(skipped)).toHaveLength(18);
  expect(initial.blob).toHaveBeenCalledTimes(2);
  expect(store.embed.mock.calls).toEqual([["export const allowed=123;"]]);
  const written = JSON.stringify(
    [...store.records.values()].flatMap((m) => [...m.values()]),
  );
  for (const content of [secret, forbidden, "export const allowed=123;"])
    expect(written).not.toContain(content);
  const changed = source("b", {
    "a.ts": "export const allowed=123;",
    "renamed.ts": "export const next=456;",
  });
  await acceptPush(db, "push-1", repo.githubId);
  expect(
    await db.queueOutbox.findFirst({
      where: { job: "index-repo", targetId: repo.id },
    }),
  ).toBeTruthy();
  store.embed.mockImplementationOnce(async () => {
    expect(await query(repo.id)).toHaveLength(1);
    throw Error("provider failure");
  });
  await expect(build(changed)).rejects.toThrow("provider failure");
  expect(await query(repo.id)).toHaveLength(1);
  await build(changed);
  expect(changed.blob.mock.calls.flat()).not.toContain(
    createHash("sha1").update("export const allowed=123;").digest("hex"),
  );
  expect(await query(repo.id)).toHaveLength(2);
  await build(source("c", { "moved.ts": "export const next=456;" }));
  expect(await query(repo.id)).toHaveLength(1);
  const other = await createRepository(db, (await createUser(db)).id);
  await db.repository.update({
    where: { id: other.id },
    data: { fullName: repo.fullName, githubId: repo.githubId },
  });
  expect(await query(other.id)).toBeNull();
  await db.$transaction((tx) =>
    buildSnapshot(
      db,
      tx,
      other.id,
      source("other", { "isolated.ts": "export const tenantTwo=true;" }),
      1024,
      store,
    ),
  );
  expect(await query(other.id)).toEqual(["export const tenantTwo=true"]);
  expect(await query(repo.id)).toEqual(["export const next=456"]);
  await db.repository.delete({ where: { id: repo.id } });
  const replacement = await createRepository(db, other.userId);
  await db.repository.update({
    where: { id: replacement.id },
    data: { fullName: repo.fullName },
  });
  expect(await query(repo.id)).toBeNull();
  expect(await query(replacement.id)).toBeNull();
  const intents = await db.queueOutbox.findMany({
    where: { targetId: { startsWith: "cleanup:" } },
  });
  expect(intents).toHaveLength(3);
  for (const intent of intents)
    await db.$transaction((tx) =>
      deleteSnapshot(tx, intent.targetId.slice(8), store),
    );
  expect(store.records.size).toBe(1);
  expect(await query(other.id)).toEqual(["export const tenantTwo=true"]);
});
test("stale index exhausts its restart limit and is visible in the existing DLQ", async () => {
  const db = database.db;
  const r = await createRepository(db, (await createUser(db)).id);
  const s = await db.indexSnapshot.create({
    data: { repositoryId: r.id, sha: "z", updatedAt: new Date(0) },
  });
  await purgeExpired(db, 14, new Date(), 1);
  expect(
    (await db.indexSnapshot.findUniqueOrThrow({ where: { id: s.id } }))
      .restartCount,
  ).toBe(1);
  await db.indexSnapshot.update({
    where: { id: s.id },
    data: { updatedAt: new Date(0) },
  });
  await purgeExpired(db, 14, new Date(), 1);
  expect(
    (await db.repository.findUniqueOrThrow({ where: { id: r.id } })).indexError,
  ).toMatch(/restart limit/i);
  expect(
    await db.queueDeadLetter.count({
      where: { targetId: r.id, job: "index-repo" },
    }),
  ).toBe(1);
});

test("only signed default branch pushes schedule indexing and a repeated delivery schedules once", async () => {
  const db = database.db;
  vi.doMock("@/env", () => ({ env: { GITHUB_WEBHOOK_SECRET: "test-key" } }));
  vi.doMock("@/lib/db", () => ({ prisma: db }));
  const { POST } = await import("../src/app/api/webhooks/github/route");
  const repo = await createRepository(db, (await createUser(db)).id);
  await db.repository.update({
    where: { id: repo.id },
    data: { githubId: 71, indexedAt: new Date() },
  });
  const id = randomUUID();
  const push = (branch: string, secret: string) => {
    const body = JSON.stringify({
      deleted: false,
      after: "a".repeat(40),
      ref: "refs/heads/" + branch,
      repository: { id: 71, default_branch: "main" },
    });
    return POST(
      new Request("http://localhost", {
        method: "POST",
        headers: {
          "x-github-delivery": id,
          "x-github-event": "push",
          "x-hub-signature-256":
            "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
        },
        body,
      }),
    );
  };
  expect((await push("main", "wrong")).status).toBe(401);
  expect((await push("topic", "test-key")).status).toBe(200);
  const where = { job_targetId: { job: "index-repo", targetId: repo.id } };
  expect(await db.queueOutbox.findUnique({ where })).toBeNull();
  expect((await push("main", "test-key")).status).toBe(202);
  await db.queueOutbox.update({ where, data: { publishedAt: new Date() } });
  expect((await push("main", "test-key")).status).toBe(202);
  expect(
    (await db.queueOutbox.findUniqueOrThrow({ where })).publishedAt,
  ).not.toBeNull();
});

test("empty index posts an explicit diff-only note even if the model omits it", async () => {
  const db = database.db;
  const r = await createRepository(db, (await createUser(db)).id);
  const job = await db.review.create({
    data: {
      repositoryId: r.id,
      headSha: "rev",
      prNumber: 1,
      prTitle: "review",
      prUrl: "url",
      review: "",
    },
  });
  const create = vi.fn(async (body: string) => ({ id: body.length }));
  const { handlers } = await import("../src/worker/handlers");
  await handlers(
    db,
    {
      fetch: async () => ({
        headSha: "rev",
        title: "title",
        description: "",
        diff: "diff",
      }),
      search: async () => ({
        tokens: 0,
        capped: false,
        context: await readyContext(db, r.id, async () => {
          throw Error("Queried a partial index");
        }),
      }),
      model: async () => ({ text: "[]", input: 1, output: 1 }),
      comments: async () => ({
        head: async () => "rev",
        find: async () => null,
        create,
        update: vi.fn(),
      }),
      index: vi.fn(),
      cleanup: vi.fn(),
    },
    "graph",
  )["generate-review"].run({ id: job.id });
  expect(create.mock.calls[0][0]).toContain("Diff-only review");
});

test("push during indexing survives completion of the earlier intent", async () => {
  const db = database.db;
  const r = await createRepository(db, (await createUser(db)).id);
  await acceptPush(db, "first-intent", r.githubId);
  const { handlers } = await import("../src/worker/handlers");
  const index = vi.fn(async () => {});
  index.mockImplementationOnce(async () => {
    await acceptPush(db, "racing-push", r.githubId);
  });
  const worker = handlers(
    db,
    {
      index,
      cleanup: vi.fn(),
      search: vi.fn(),
      fetch: vi.fn(),
      model: vi.fn(),
      comments: vi.fn(),
    },
    "graph",
  )["index-repo"];
  await worker.run({ id: r.id });
  await worker.run({ id: r.id });
  await worker.run({ id: r.id });
  expect(index).toHaveBeenCalledTimes(2);
});
test("remote deletion retires snapshots and failed namespace removal replays through the existing DLQ", async () => {
  const db = database.db;
  const r = await createRepository(db, (await createUser(db)).id);
  const s = await db.indexSnapshot.create({
    data: { repositoryId: r.id, sha: "dead", status: "READY" },
  });
  const { retireGithubRepository } =
    await import("../src/modules/github/lib/push");
  await retireGithubRepository(db, randomUUID(), r.githubId);
  const targetId = "cleanup:" + s.id;
  const letter = {
    id: randomUUID(),
    job: "index-repo" as const,
    targetId,
    attempt: 1,
    deliveryLimitExceeded: true,
  };
  const { storeLetter, replayLetter } =
    await import("../src/lib/queue/dead-letters");
  await storeLetter(db, letter);
  expect(
    await db.indexSnapshot.findUniqueOrThrow({ where: { id: s.id } }),
  ).toMatchObject({
    status: "SUPERSEDED",
    error: "Broker delivery limit exceeded",
  });
  expect(await replayLetter(db, letter.id)).toBe("Queued for replay");
  const store = new Fake();
  await db.$transaction((tx) => deleteSnapshot(tx, s.id, store));
  expect(await db.indexSnapshot.findUnique({ where: { id: s.id } })).toBeNull();
});

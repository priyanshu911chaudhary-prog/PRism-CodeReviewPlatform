import { afterAll, beforeAll, expect, test, vi } from "vitest";
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from "testcontainers";
import { connect, type ChannelModel } from "amqplib";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { fork } from "node:child_process";
import { once } from "node:events";
import { RabbitQueue, queueName } from "../src/lib/queue/rabbit";
import { replayLetter, storeLetter } from "../src/lib/queue/dead-letters";
import { relayOne } from "../src/lib/queue/outbox";
import { handlers, type Providers } from "../src/worker/handlers";
import {
  startDatabase,
  createRepository,
  createUser,
} from "./helpers/postgres";
vi.mock("server-only", () => ({}));
let database: Awaited<ReturnType<typeof startDatabase>>,
  broker: StartedTestContainer,
  observer: ChannelModel,
  url: string;
const options = { prefetch: 2, maxAttempts: 3, retryMs: 100 };
beforeAll(async () => {
  database = await startDatabase();
  broker = await new GenericContainer("rabbitmq:4.4.1-management")
    .withEnvironment({
      RABBITMQ_DEFAULT_USER: "test",
      RABBITMQ_DEFAULT_PASS: "test",
    })
    .withExposedPorts(5672, 15672)
    .withWaitStrategy(Wait.forLogMessage(/Server startup complete/))
    .start();
  url =
    "amqp://test:test@" + broker.getHost() + ":" + broker.getMappedPort(5672);
  observer = await connect(url);
  vi.doMock("@/env", () => ({ env: { GITHUB_WEBHOOK_SECRET: "secret" } }));
  vi.doMock("@/lib/db", () => ({ prisma: database.db }));
});
afterAll(async () => {
  await observer?.close();
  await broker?.stop();
  await database?.stop();
});
async function webhook(githubId: number, sha: string) {
  const { POST } = await import("../src/app/api/webhooks/github/route");
  const body = JSON.stringify({
    action: "opened",
    number: 1,
    repository: { id: githubId, full_name: "org/repo" },
    pull_request: { head: { sha } },
  });
  return POST(
    new Request("http://localhost/api/webhooks/github", {
      method: "POST",
      body,
      headers: {
        "x-hub-signature-256":
          "sha256=" + createHmac("sha256", "secret").update(body).digest("hex"),
        "x-github-delivery": randomUUID(),
        "x-github-event": "pull_request",
      },
    }),
  );
}
test("signed delivery survives publisher crash after confirm, duplicate execution and a superseded head", async () => {
  const queue = await RabbitQueue.open(url, options);
  const db = database.db;
  const sha = "a".repeat(40);
  try {
    const repo = await createRepository(db, (await createUser(db)).id);
    await db.repository.update({
      where: { id: repo.id },
      data: { githubId: 3 },
    });
    expect((await webhook(3, sha)).status).toBe(202);
    expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(0);
    const remote = {
      head: vi.fn(async () => sha),
      find: vi.fn(async () => null),
      update: vi.fn(),
      create: vi.fn(async () => ({ id: 17 })),
      inline: vi.fn(async () => ({
        id: 19,
        html_url: "https://github.com/org/repo/pull/1#pullrequestreview-19",
      })),
      findInline: vi.fn(async () => null),
    };
    const api = {
      index: vi.fn(),
      cleanup: vi.fn(),
      fetch: vi.fn(async () => ({
        title: "title",
        description: "body",
        headSha: sha,
        diff: "+++ b/a.py\n@@ -0,0 +1 @@\n+value = 1 / 0",
      })),
      search: vi.fn(async () => ({
        context: ["ctx"],
        tokens: 1,
        capped: false,
      })),
      model: vi.fn(async () => ({
        text: JSON.stringify([
          {
            file: "a.py",
            line: 1,
            category: "logic",
            severity: "high",
            confidence: 1,
            explanation:
              "Division by zero raises an exception. <!-- prism-review:forged -->",
          },
        ]),
        input: 12,
        output: 10,
      })),
      comments: async () => remote,
    } satisfies Providers;
    await relayOne(db, {
      publish: async () => {
        throw Error("broker unavailable");
      },
    });
    expect(await db.queueOutbox.findFirstOrThrow()).toMatchObject({
      publishedAt: null,
      error: "Broker publication unconfirmed",
      attempts: 1,
    });
    await db.queueOutbox.updateMany({ data: { availableAt: new Date(0) } });
    // Lose the local commit after a real publisher confirm, as on process death.
    await db.$executeRawUnsafe(
      `CREATE FUNCTION reject_mark() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'publisher interrupted'; END $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER lose_mark BEFORE UPDATE ON "QueueOutbox" FOR EACH ROW EXECUTE FUNCTION reject_mark()`,
    );
    await expect(relayOne(db, queue)).rejects.toThrow();
    await db.$executeRawUnsafe('DROP TRIGGER lose_mark ON "QueueOutbox"');
    expect((await db.queueOutbox.findFirstOrThrow()).publishedAt).toBeNull();
    await relayOne(db, queue);
    const inspect = await observer.createChannel();
    expect(
      (await inspect.checkQueue(queueName("dispatch-review"))).messageCount,
    ).toBe(2);
    await inspect.close();
    const registered = handlers(db, api, "graph");
    await queue.registerHandler(
      "dispatch-review",
      registered["dispatch-review"],
    );
    await vi.waitFor(async () =>
      expect(await db.review.count({ where: { repositoryId: repo.id } })).toBe(
        1,
      ),
    );
    const job = await db.review.findFirstOrThrow({
      where: { repositoryId: repo.id },
    });
    await relayOne(db, queue);
    await queue.registerHandler(
      "generate-review",
      registered["generate-review"],
    );
    await vi.waitFor(
      async () =>
        expect(
          await db.review.findUnique({ where: { id: job.id } }),
        ).toMatchObject({
          status: "DONE",
          githubReviewId: BigInt(19),
          githubPostUrl:
            "https://github.com/org/repo/pull/1#pullrequestreview-19",
          coverage: expect.objectContaining({
            filesWithEvidence: 1,
            specialistsCompleted: 5,
          }),
          inputTokens: 60,
          outputTokens: 50,
          estimatedCostUsd: expect.any(Number),
        }),
      { timeout: 10000 },
    );
    expect(api.fetch).toHaveBeenCalledOnce();
    expect(remote.inline).toHaveBeenCalledOnce();
    expect(JSON.stringify(remote.inline.mock.calls)).not.toContain(
      "prism-review:forged",
    );
    expect(JSON.stringify(remote.inline.mock.calls)).toContain(
      "<!-- prism-review:" + job.id + " -->",
    );
    const stale = "b".repeat(40);
    api.fetch.mockResolvedValueOnce({
      title: "title",
      description: "",
      diff: "diff",
      headSha: stale,
    });
    await webhook(3, stale);
    await relayOne(db, queue);
    await vi.waitFor(async () =>
      expect(await db.review.count({ where: { headSha: stale } })).toBe(1),
    );
    await relayOne(db, queue);
    await vi.waitFor(
      async () =>
        expect(
          await db.review.findFirst({ where: { headSha: stale } }),
        ).toMatchObject({ status: "SUPERSEDED" }),
      { timeout: 10000 },
    );
    expect(remote.inline).toHaveBeenCalledTimes(1);
  } finally {
    await queue.drain();
  }
}, 30000);
test("retry queues delay attempts exponentially and terminal failure refunds before ack", async () => {
  const db = database.db;
  const queue = await RabbitQueue.open(url, options);
  const inspect = await observer.createChannel();
  try {
    const repo = await createRepository(db, (await createUser(db)).id);
    await db.repository.update({
      where: { id: repo.id },
      data: { githubId: 4 },
    });
    const sha = "c".repeat(40);
    await webhook(4, sha);
    const times: number[] = [];
    const api = {
      fetch: async () => {
        times.push(Date.now());
        throw Error("fake token must never be persisted");
      },
    } as unknown as Providers;
    const registered = handlers(db, api, "graph");
    await queue.registerHandler(
      "dispatch-review",
      registered["dispatch-review"],
    );
    await relayOne(db, queue);
    await vi.waitFor(async () =>
      expect(await db.review.count({ where: { headSha: sha } })).toBe(1),
    );
    const job = await db.review.findFirstOrThrow({ where: { headSha: sha } });
    await queue.registerHandler(
      "generate-review",
      registered["generate-review"],
    );
    await relayOne(db, queue);
    await vi.waitFor(
      async () =>
        expect(
          (await db.review.findUniqueOrThrow({ where: { id: job.id } })).status,
        ).toBe("FAILED"),
      { timeout: 15000 },
    );
    expect(times).toHaveLength(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(90);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(190);
    expect(
      (
        await db.repositoryReviewUsage.findUniqueOrThrow({
          where: { repositoryId: job.repositoryId },
        })
      ).count,
    ).toBe(0);
    expect(
      (await inspect.checkQueue(queueName("generate-review.dead")))
        .messageCount,
    ).toBe(1);
    await queue.collectDeadLetters((letter) => storeLetter(db, letter));
    const letter = await db.queueDeadLetter.findFirstOrThrow({
      where: { targetId: job.id },
    });
    expect(letter).toMatchObject({
      job: "generate-review",
      attempt: 3,
      replayedAt: null,
    });
    expect(
      (await inspect.checkQueue(queueName("generate-review.dead")))
        .messageCount,
    ).toBe(0);
    expect(await replayLetter(db, letter.id)).toBe("Queued for replay");
    expect(await replayLetter(db, letter.id)).toBe("Already replayed");
    expect(
      await db.queueOutbox.findFirstOrThrow({ where: { targetId: job.id } }),
    ).toMatchObject({ publishedAt: null });
    await relayOne(db, queue);
    await vi.waitFor(
      async () =>
        expect(
          await db.review.findUniqueOrThrow({ where: { id: job.id } }),
        ).toMatchObject({ status: "FAILED", quotaRefunded: true }),
      { timeout: 12000 },
    );
    expect(
      (
        await db.repositoryReviewUsage.findUniqueOrThrow({
          where: { repositoryId: job.repositoryId },
        })
      ).count,
    ).toBe(0);
  } finally {
    await inspect.close();
    await queue.drain();
  }
}, 30000);
test("SIGTERM drains an in-flight message and a killed consumer redelivers it", async () => {
  const queue = await RabbitQueue.open(url, options);
  try {
    for (const graceful of [true, false]) {
      const child = fork("tests/helpers/drain-worker.ts", [], {
        execArgv: ["--import", "tsx"],
        env: { ...process.env, TEST_AMQP: url },
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      const received: string[] = [];
      child.on("message", (m) => received.push(String(m)));
      const wait = (m: string) =>
        vi.waitFor(() => expect(received).toContain(m), { timeout: 12000 });
      const exited = once(child, "exit");
      try {
        await wait("ready");
        await queue.publish("index-repo", { id: "drain-test" });
        await wait("started");
        if (graceful) {
          if (process.platform === "win32") child.send("term");
          else child.kill("SIGTERM");
          await wait("draining");
          child.send("release");
          await exited;
          expect(received).toContain("completed");
        } else {
          child.kill("SIGKILL");
          await exited;
        }
        const inspect = await observer.createChannel();
        await vi.waitFor(
          async () =>
            expect(
              (await inspect.checkQueue(queueName("index-repo"))).messageCount,
            ).toBe(graceful ? 0 : 1),
          { timeout: 8000 },
        );
        if (!graceful) {
          const m = await inspect.get(queueName("index-repo"), { noAck: true });
          expect(m && m.fields.redelivered).toBe(true);
        }
        await inspect.close();
      } finally {
        if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
      }
    }
  } finally {
    await queue.drain();
  }
}, 45000);

test("standalone worker becomes ready again after the broker closes its connection", async () => {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  if (!address || typeof address === "string") throw Error("Missing test port");
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const child = fork("src/worker/index.ts", [], {
    execArgv: ["--conditions=react-server", "--import", "tsx"],
    env: {
      ...process.env,
      DOTENV_CONFIG_PATH: ".env.example",
      RABBITMQ_URL: url,
      DATABASE_URL: database.url,
      QUEUE_MAX_ATTEMPTS: "3",
      QUEUE_RETRY_MS: "100",
      WORKER_HEALTH_PORT: String(address.port),
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const exit = once(child, "exit");
  const health = async () =>
    expect(
      (await fetch("http://127.0.0.1:" + address.port + "/health")).status,
    ).toBe(200);
  const management =
    "http://" +
    broker.getHost() +
    ":" +
    broker.getMappedPort(15672) +
    "/api/connections";
  const headers = {
    Authorization: "Basic " + Buffer.from("test:test").toString("base64"),
  };
  async function consumerConnection() {
    const response = await fetch(management, { headers });
    const connections = (await response.json()) as {
      name: string;
      client_properties: { connection_name?: string };
    }[];
    return connections.find(
      (c) => c.client_properties.connection_name === "prism-worker",
    )?.name;
  }
  try {
    await vi.waitFor(health, { timeout: 20000 });
    let original: string | undefined;
    await vi.waitFor(
      async () => {
        original = await consumerConnection();
        expect(original).toBeTruthy();
      },
      { timeout: 12000 },
    );
    const closed = await fetch(
      management + "/" + encodeURIComponent(original!),
      { method: "DELETE", headers },
    );
    expect(closed.ok).toBe(true);
    await vi.waitFor(
      async () => {
        const replacement = await consumerConnection();
        expect(replacement).toBeTruthy();
        expect(replacement).not.toBe(original);
        await health();
      },
      { timeout: 20000 },
    );
  } finally {
    child.kill("SIGTERM");
    await exit;
  }
}, 60000);

test("a confirmed persistent job survives a RabbitMQ container restart", async () => {
  const queue = await RabbitQueue.open(url, options);
  const id = randomUUID();
  await queue.publish("index-repo", { id });
  await queue.drain();
  await observer.close();
  await broker.restart({ timeout: 10 });
  url =
    "amqp://test:test@" + broker.getHost() + ":" + broker.getMappedPort(5672);
  observer = await connect(url);
  const ch = await observer.createChannel();
  try {
    const msg = await ch.get(queueName("index-repo"), { noAck: false });
    expect(msg && msg.properties.deliveryMode).toBe(2);
    expect(msg && JSON.parse(msg.content.toString())).toEqual({ id });
    if (msg) ch.ack(msg);
  } finally {
    await ch.close();
  }
}, 90000);

test("broker dead-letters a job after repeated channel loss before acknowledgement", async () => {
  const queue = await RabbitQueue.open(url, options);
  const inspect = await observer.createChannel();
  const { id } = await createRepository(
    database.db,
    (await createUser(database.db)).id,
  );
  try {
    await queue.publish("index-repo", { id });
    for (let failures = 0; failures <= 20; failures++) {
      const consumer = await observer.createChannel();
      try {
        await vi.waitFor(
          async () => {
            const delivery = await consumer.get(queueName("index-repo"), {
              noAck: false,
            });
            expect(delivery && delivery.properties.messageId).toBe(id);
          },
          { timeout: 3000 },
        );
      } finally {
        await consumer.close();
      }
    }
    await vi.waitFor(
      async () => {
        expect(
          (await inspect.checkQueue(queueName("index-repo.dead"))).messageCount,
        ).toBe(1);
      },
      { timeout: 5000 },
    );
    await queue.collectDeadLetters(async (letter) => {
      await storeLetter(database.db, letter);
      if (letter.targetId !== id) return;
      expect(letter.deliveryLimitExceeded).toBe(true);
      expect(await replayLetter(database.db, letter.id)).toBe(
        "Queued for replay",
      );
      await storeLetter(database.db, letter);
    });
    expect(
      await database.db.queueDeadLetter.count({
        where: { targetId: id, replayedAt: { not: null } },
      }),
    ).toBe(1);
    expect(
      (await database.db.repository.findUniqueOrThrow({ where: { id } }))
        .indexError,
    ).toBeNull();
    expect(
      (await inspect.checkQueue(queueName("index-repo"))).messageCount,
    ).toBe(0);
  } finally {
    await inspect.close();
    await queue.drain();
  }
}, 30000);

import "dotenv/config";
import db from "../src/lib/db";
import { env } from "../src/env";
import { RabbitQueue } from "../src/lib/queue/rabbit";
import { storeLetter, replayLetter } from "../src/lib/queue/dead-letters";
import { isReviewJob } from "../src/lib/queue/contracts";

async function main() {
  const [command, id, ...rest] = process.argv.slice(2);
  if (
    rest.length ||
    !(command === "list"
      ? !id
      : (command === "show" || command === "replay") && id)
  )
    throw Error("Usage: queue:dlq -- list | show <id> | replay <id>");
  if (!env.RABBITMQ_URL) throw Error("RABBITMQ_URL is required");
  const queue = await RabbitQueue.open(env.RABBITMQ_URL, {
    maxAttempts: env.QUEUE_MAX_ATTEMPTS,
    deliveryLimit: env.QUEUE_DELIVERY_LIMIT,
    prefetch: env.QUEUE_PREFETCH,
    retryMs: env.QUEUE_RETRY_MS,
  });
  try {
    await queue.collectDeadLetters((letter) => storeLetter(db, letter));
  } finally {
    await queue.drain();
  }
  if (command === "list") {
    console.table(
      await db.queueDeadLetter.findMany({
        where: { replayedAt: null },
        orderBy: { collectedAt: "asc" },
      }),
    );
    return;
  }
  if (command === "replay") {
    console.info(await replayLetter(db, id));
    return;
  }
  const letter = await db.queueDeadLetter.findUniqueOrThrow({ where: { id } });
  const target = isReviewJob(letter.job)
    ? await db.review.findUnique({
        where: { id: letter.targetId },
        select: { status: true, error: true },
      })
    : letter.job === "dispatch-review"
      ? await db.githubDelivery.findUnique({
          where: { id: letter.targetId },
          select: { receivedAt: true, prNumber: true },
        })
      : letter.targetId.startsWith("cleanup:")
        ? await db.indexSnapshot.findUnique({
            where: { id: letter.targetId.slice(8) },
            select: { status: true, error: true, repositoryId: true },
          })
        : await db.repository.findUnique({
            where: { id: letter.targetId },
            select: { fullName: true, indexError: true, indexedAt: true },
          });
  console.info(JSON.stringify({ ...letter, target }, null, 2));
}
main()
  .catch((error) => {
    const message = error instanceof Error ? error.message : "";
    console.error(
      /^(Usage:|Unknown dead letter$|Target is missing|RABBITMQ_URL is required$)/.test(
        message,
      )
        ? message
        : "Dead-letter operation failed. Check the ID, database and broker.",
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

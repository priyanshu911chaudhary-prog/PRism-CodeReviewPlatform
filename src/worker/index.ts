import "dotenv/config";
import db from "@/lib/db";
import { env } from "@/env";
import { baseline } from "@/modules/ai/lib/single-prompt";
import { handlers } from "./handlers";
import { providers } from "./providers";
import { runWorker } from "./runtime";
const stop = new AbortController();
process.once("SIGTERM", () => stop.abort());
process.once("SIGINT", () => stop.abort());
if (!env.RABBITMQ_URL)
  throw new Error("RABBITMQ_URL is required for the worker");
runWorker(
  db,
  handlers(db, providers(db), env.REVIEW_PIPELINE, baseline(db)),
  env.RABBITMQ_URL,
  {
    deliveryLimit: env.QUEUE_DELIVERY_LIMIT,
    prefetch: env.QUEUE_PREFETCH,
    maxAttempts: env.QUEUE_MAX_ATTEMPTS,
    retryMs: env.QUEUE_RETRY_MS,
  },
  env.WORKER_HEALTH_PORT,
  stop.signal,
  env.QUEUE_RETENTION_DAYS,
  env.QUEUE_RESTART_LIMIT,
)
  .catch(() => {
    console.error("Worker startup failed");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

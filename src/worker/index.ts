import "dotenv/config";
import db from "@/lib/db";
import { env } from "@/env";
import { handlers } from "./handlers";
import { providers } from "./providers";
import { runWorker } from "./runtime";
const stop = new AbortController();
process.once("SIGTERM", () => stop.abort());
process.once("SIGINT", () => stop.abort());
runWorker(
  db,
  handlers(db, providers(db)),
  env.RABBITMQ_URL,
  {
    prefetch: env.QUEUE_PREFETCH,
    maxAttempts: env.QUEUE_MAX_ATTEMPTS,
    retryMs: env.QUEUE_RETRY_MS,
  },
  env.WORKER_HEALTH_PORT,
  stop.signal,
)
  .catch(() => {
    console.error("Worker startup failed");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

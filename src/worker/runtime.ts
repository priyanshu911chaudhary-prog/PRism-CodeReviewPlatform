import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { jobs, type Job, type Handler } from "@/lib/queue/contracts";
import { RabbitQueue, type Options } from "@/lib/queue/rabbit";
import { relayOne } from "@/lib/queue/outbox";
import type { PrismaClient } from "@/generated/prisma/client";

export async function runWorker(
  db: PrismaClient,
  handlers: Record<Job, Handler>,
  url: string,
  options: Options,
  port: number,
  signal: AbortSignal,
) {
  let ready = false;
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/health" ? (ready ? 200 : 503) : 404);
    res.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, resolve);
  });
  let failures = 0;
  try {
    while (!signal.aborted) {
      let queue: RabbitQueue | undefined;
      const session = new AbortController();
      const stop = () => session.abort();
      signal.addEventListener("abort", stop, { once: true });
      try {
        if (signal.aborted) break;
        queue = await RabbitQueue.open(url, options);
        void queue.closed.then(stop);
        for (const job of jobs) await queue.registerHandler(job, handlers[job]);
        while (!session.signal.aborted) {
          const published = await relayOne(db, queue);
          ready = true;
          failures = 0;
          if (!published)
            await delay(250, undefined, { signal: session.signal });
        }
      } catch {
        if (!signal.aborted)
          console.error("Worker connection or relay unavailable");
      } finally {
        ready = false;
        signal.removeEventListener("abort", stop);
        await queue?.drain();
      }
      if (!signal.aborted)
        await delay(
          Math.min(30000, 500 * 2 ** Math.min(failures++, 6)),
          undefined,
          { signal },
        ).catch(() => {});
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

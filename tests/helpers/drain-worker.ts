import { RabbitQueue } from "../../src/lib/queue/rabbit";
async function main() {
  const queue = await RabbitQueue.open(process.env.TEST_AMQP!, {
    prefetch: 1,
    maxAttempts: 3,
    retryMs: 100,
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  process.on("SIGTERM", () => {
    process.send?.("draining");
    void queue.drain().then(() => process.disconnect());
  });
  process.on("message", (m) => {
    if (m === "term") process.emit("SIGTERM");
    if (m === "release") release();
  });
  await queue.registerHandler("index-repo", {
    run: async () => {
      process.send?.("started");
      await gate;
      process.send?.("completed");
    },
    failed: async () => {},
  });
  process.send?.("ready");
}
void main();

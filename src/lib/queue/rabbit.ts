import { randomUUID } from "node:crypto";
import {
  connect,
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
} from "amqplib";
import {
  jobs,
  payloadSchema,
  type Handler,
  type Job,
  type Payload,
  type Queue,
} from "./contracts";

import type { DeadLetter } from "./dead-letters";
const exchange = "prism.jobs";
export const queueName = (key: string) => "prism." + key;
export interface Options {
  deliveryLimit?: number;
  prefetch: number;
  maxAttempts: number;
  retryMs: number;
}
export class RabbitQueue implements Queue {
  private tags: string[] = [];
  private active = new Set<Promise<void>>();
  private returned = new Set<string>();
  private stopped = false;
  private constructor(
    private conn: ChannelModel,
    private ch: ConfirmChannel,
    private options: Options,
  ) {
    ch.on("return", (msg) => this.returned.add(msg.properties.correlationId));
    ch.on("error", () => {});
  }
  static async open(url: string, options: Options) {
    const conn = await connect(url, {
      timeout: 10000,
      clientProperties: { connection_name: "prism-worker" },
    });
    conn.on("error", () => {});
    try {
      const queue = new RabbitQueue(
        conn,
        await conn.createConfirmChannel(),
        options,
      );
      await queue.topology();
      return queue;
    } catch (error) {
      await conn.close().catch(() => {});
      throw error;
    }
  }
  readonly closed = new Promise<void>((resolve) => {
    this.signalClosed = resolve;
  });
  declare private signalClosed: () => void;
  private async topology() {
    this.conn.once("close", () => this.signalClosed());
    this.ch.once("close", () => this.signalClosed());
    await this.ch.assertExchange(exchange, "direct", { durable: true });
    for (const job of jobs) {
      await this.bind(job + ".dead");
      await this.bind(job, {
        "x-dead-letter-exchange": exchange,
        "x-dead-letter-routing-key": job + ".dead",
        "x-dead-letter-strategy": "at-least-once",
        "x-overflow": "reject-publish",
      });
      for (let attempt = 1; attempt < this.options.maxAttempts; attempt++) {
        await this.bind(job + ".retry." + attempt, {
          "x-message-ttl": this.options.retryMs * 2 ** (attempt - 1),
          "x-dead-letter-exchange": exchange,
          "x-dead-letter-routing-key": job,
          "x-dead-letter-strategy": "at-least-once",
          "x-overflow": "reject-publish",
        });
      }
    }
    await this.ch.prefetch(this.options.prefetch);
  }
  private async bind(key: string, args: Record<string, string | number> = {}) {
    await this.ch.assertQueue(queueName(key), {
      durable: true,
      arguments: {
        "x-queue-type": "quorum",
        "x-delivery-limit": this.options.deliveryLimit ?? 20,
        ...args,
      },
    });
    await this.ch.bindQueue(queueName(key), exchange, key);
  }
  private async send(key: string, payload: Payload, attempt: number) {
    const correlationId = randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => {
          reject(Error("Broker confirmation timed out"));
          this.signalClosed();
          void this.conn.close().catch(() => {});
        }, 15000);
        this.ch.publish(
          exchange,
          key,
          Buffer.from(JSON.stringify(payload)),
          {
            persistent: true,
            mandatory: true,
            contentType: "application/json",
            correlationId,
            messageId: payload.id,
            headers: { attempt },
          },
          (err) => (err ? reject(err) : resolve()),
        );
      });
      if (this.returned.has(correlationId)) throw Error("Unroutable message");
    } finally {
      clearTimeout(timer);
      this.returned.delete(correlationId);
    }
  }
  publish(job: Job, payload: Payload) {
    return this.send(job, payloadSchema.parse(payload), 1);
  }
  async registerHandler(job: Job, handler: Handler) {
    const { consumerTag } = await this.ch.consume(
      queueName(job),
      (msg) => {
        if (!msg) {
          if (!this.stopped) this.signalClosed();
          return;
        }
        const work = this.consume(job, handler, msg).catch(async () => {
          // Closing requeues unacknowledged work when a retry transfer or DB write fails.
          this.signalClosed();
          await this.conn.close().catch(() => {});
        });
        this.active.add(work);
        void work.finally(() => this.active.delete(work));
      },
      { noAck: false },
    );
    this.tags.push(consumerTag);
  }
  private async consume(job: Job, handler: Handler, msg: ConsumeMessage) {
    let payload: Payload;
    let attempt: number;
    try {
      payload = payloadSchema.parse(JSON.parse(msg.content.toString()));
      attempt = msg.properties.headers?.attempt ?? 1;
      if (
        !Number.isSafeInteger(attempt) ||
        attempt < 1 ||
        attempt > this.options.maxAttempts
      )
        throw Error("Invalid attempt");
    } catch {
      // Do not copy arbitrary bodies or credentials into the dead-letter queue.
      await this.send(job + ".dead", { id: "invalid-message" }, 1);
      this.ch.ack(msg);
      return;
    }
    try {
      await handler.run(payload);
    } catch (cause) {
      if (attempt < this.options.maxAttempts)
        await this.send(job + ".retry." + attempt, payload, attempt + 1);
      else {
        await this.send(job + ".dead", payload, attempt);
        const status =
          cause && typeof cause === "object" && "status" in cause
            ? cause.status
            : undefined;
        const reason =
          typeof status === "number" && Number.isInteger(status)
            ? "Provider HTTP " + status
            : "Job execution failed";
        await handler.failed(payload, reason);
      }
    }
    this.ch.ack(msg);
  }
  async collectDeadLetters(store: (letter: DeadLetter) => Promise<void>) {
    for (const job of jobs) {
      const name = queueName(job + ".dead");
      const { messageCount } = await this.ch.checkQueue(name);
      for (let n = 0; n < messageCount; n++) {
        const msg = await this.ch.get(name, { noAck: false });
        if (!msg) break;
        // Every dead letter published by this adapter has a stable correlation ID.
        const id = msg.properties.correlationId;
        if (typeof id !== "string" || !id)
          throw Error("Missing dead-letter ID");
        const payload = payloadSchema.parse(JSON.parse(msg.content.toString()));
        await store({
          id,
          job,
          deliveryLimitExceeded:
            msg.properties.headers?.["x-last-death-reason"] ===
            "delivery_limit",
          targetId: payload.id,
          attempt: Number(msg.properties.headers?.attempt ?? 1),
        });
        this.ch.ack(msg);
      }
    }
  }
  async drain() {
    this.stopped = true;
    await Promise.allSettled(this.tags.map((tag) => this.ch.cancel(tag)));
    await Promise.allSettled([...this.active]);
    // A channel-close handshake flushes buffered acknowledgements before connection close.
    await this.ch.close().catch(() => {});
    await this.conn.close().catch(() => {});
  }
}

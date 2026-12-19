import { z } from "zod";

export const jobs = [
  "index-repo",
  "dispatch-review",
  "generate-review",
  "generate-private-review",
] as const;
export type Job = (typeof jobs)[number];
export function isReviewJob(job: string) {
  return job === "generate-review" || job === "generate-private-review";
}
export const payloadSchema = z.strictObject({ id: z.string().min(1).max(128) });
export type Payload = z.infer<typeof payloadSchema>;
export interface Handler {
  run(payload: Payload): Promise<void>;
  failed(payload: Payload, reason: string): Promise<void>;
}
export interface Queue {
  publish(job: Job, payload: Payload): Promise<void>;
  registerHandler(job: Job, handler: Handler): Promise<void>;
}

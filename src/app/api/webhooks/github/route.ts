import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "@/env";
import { acceptDelivery } from "@/modules/github/lib/delivery";

const push = z.object({
  ref: z.string().max(1024),
  deleted: z.boolean(),
  after: z.string().regex(/^[a-f0-9]{40}$/i),
  repository: z.object({
    id: z.int().positive(),
    default_branch: z.string().min(1).max(255),
  }),
});
const pullRequest = z.object({
  pull_request: z.object({
    head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/i) }),
    draft: z.boolean().optional(),
  }),
  action: z.string().min(1),
  number: z.int().positive(),
  repository: z.object({
    id: z.int().positive(),
    full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  }),
});
export async function POST(req: Request) {
  const body = Buffer.from(await req.arrayBuffer());
  const header = req.headers.get("x-hub-signature-256") ?? "";
  const expected = createHmac("sha256", env.GITHUB_WEBHOOK_SECRET)
    .update(body)
    .digest();
  if (
    !/^sha256=[a-f0-9]{64}$/.test(header) ||
    !timingSafeEqual(expected, Buffer.from(header.slice(7), "hex"))
  )
    return new Response(null, { status: 401 });
  const delivery = z.uuid().safeParse(req.headers.get("x-github-delivery"));
  if (!delivery.success) return new Response(null, { status: 400 });
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (req.headers.get("x-github-event") === "repository") {
    const event = z
      .object({
        action: z.string(),
        repository: z.object({ id: z.int().positive() }),
      })
      .safeParse(payload);
    if (!event.success) return new Response(null, { status: 400 });
    if (event.data.action !== "deleted")
      return new Response(null, { status: 200 });
    try {
      const { retireGithubRepository } =
        await import("@/modules/github/lib/push");
      const { prisma } = await import("@/lib/db");
      await retireGithubRepository(
        prisma,
        delivery.data,
        BigInt(event.data.repository.id),
      );
      return new Response(null, { status: 202 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  if (req.headers.get("x-github-event") === "push") {
    const parsed = push.safeParse(payload);
    if (!parsed.success) return new Response(null, { status: 400 });
    const { repository, ref, deleted } = parsed.data;
    if (deleted || ref !== "refs/heads/" + repository.default_branch)
      return new Response(null, { status: 200 });
    try {
      const { acceptPush } = await import("@/modules/github/lib/push");
      const { prisma } = await import("@/lib/db");
      await acceptPush(prisma, delivery.data, BigInt(repository.id));
      return new Response(null, { status: 202 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  if (req.headers.get("x-github-event") !== "pull_request")
    return new Response(null, { status: 200 });
  const result = pullRequest.safeParse(payload);
  if (!result.success) return new Response(null, { status: 400 });
  if (env.REVIEW_DISABLED)
    return Response.json({ message: "Reviews are disabled in this demo." });
  if (
    ["opened", "synchronize", "ready_for_review"].includes(result.data.action)
  ) {
    try {
      await acceptDelivery(
        delivery.data,
        result.data.repository.id,
        result.data.number,
        result.data.pull_request.head.sha,
        result.data.action === "ready_for_review"
          ? false
          : result.data.pull_request.draft,
      );
      return new Response(null, { status: 202 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  return new Response(null, { status: 200 });
}

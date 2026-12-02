import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "@/env";
import { acceptDelivery } from "@/modules/github/lib/delivery";

const pullRequest = z.object({
  pull_request: z
    .object({ head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/i) }) })
    .optional(),
  action: z.string().min(1),
  number: z.int().positive(),
  repository: z.object({ full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/) }),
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
  if (req.headers.get("x-github-event") !== "pull_request")
    return new Response(null, { status: 200 });
  const result = pullRequest.safeParse(payload);
  if (!result.success) return new Response(null, { status: 400 });
  if (["opened", "synchronize"].includes(result.data.action)) {
    const [owner, repo] = result.data.repository.full_name.split("/");
    try {
      const head = result.data.pull_request?.head.sha;
      if (head)
        await acceptDelivery(
          delivery.data,
          owner,
          repo,
          result.data.number,
          head,
        );
      else await acceptDelivery(delivery.data, owner, repo, result.data.number);
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  return new Response(null, { status: 200 });
}

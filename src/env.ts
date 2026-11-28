import { z } from "zod";

const required = z.string().trim().min(1);
const httpUrl = z.url({ protocol: /^https?$/ });
const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  NEXT_PUBLIC_APP_BASE_URL: httpUrl,
  NEXT_PUBLIC_DEMO_MODE: z.enum(["true", "false"]).default("false"),
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  SMTP_FROM: z.email(),
  BETTER_AUTH_SECRET: z.string().min(32),
  GITHUB_WEBHOOK_SECRET: z.string().min(32),
  GITHUB_CLIENT_ID: required,
  GITHUB_CLIENT_SECRET: required,
  PINECONE_API_KEY: required,
  GOOGLE_GENERATIVE_AI_API_KEY: required,
  POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
  POLAR_ACCESS_TOKEN: required,
  POLAR_PRODUCT_ID: z.uuid(),
  POLAR_WEBHOOK_SECRET: required,
  POLAR_SUCCESS_URL: httpUrl,
  INNGEST_EVENT_KEY: required.optional(),
  INNGEST_SIGNING_KEY: required.optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const keys = parsed.error.issues.map((issue) => issue.path.join("."));
  throw new Error("Invalid environment variables: " + keys.join(", "));
}

export const env = parsed.data;

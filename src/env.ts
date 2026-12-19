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
  PINECONE_INDEX_NAME: required.default("prism-v2"),
  GOOGLE_GENERATIVE_AI_API_KEY: required,
  POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
  POLAR_ACCESS_TOKEN: required,
  POLAR_PRODUCT_ID: z.uuid(),
  POLAR_WEBHOOK_SECRET: required,
  POLAR_SUCCESS_URL: httpUrl,
  RABBITMQ_URL: z.url({ protocol: /^amqps?$/ }).optional(),
  QUEUE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(14),
  QUEUE_DELIVERY_LIMIT: z.coerce
    .number()
    .int()
    .min(1)
    .max(2147483647)
    .default(20),
  QUEUE_RESTART_LIMIT: z.coerce
    .number()
    .int()
    .min(0)
    .max(2147483647)
    .default(3),
  REVIEW_DISABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  REVIEW_PIPELINE: z.enum(["legacy", "graph"]).default("legacy"),
  REVIEW_MAX_FILES: z.coerce.number().int().min(1).max(64).default(16),
  REVIEW_MAX_FINDINGS: z.coerce.number().int().min(1).max(32).default(12),
  REVIEW_MAX_TOKENS: z.coerce
    .number()
    .int()
    .min(8192)
    .max(100000)
    .default(32000),
  INDEX_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(4 * 1024 * 1024)
    .default(262144),
  QUEUE_PREFETCH: z.coerce.number().int().min(1).max(64).default(4),
  QUEUE_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(8).default(5),
  QUEUE_RETRY_MS: z.coerce.number().int().min(10).max(60000).default(1000),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const keys = parsed.error.issues.map((issue) => issue.path.join("."));
  throw new Error("Invalid environment variables: " + keys.join(", "));
}

export const env = parsed.data;

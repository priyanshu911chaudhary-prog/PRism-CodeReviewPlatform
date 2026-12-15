# PRism

PRism connects GitHub repositories, indexes code in Pinecone, and posts Gemini-generated pull request reviews through a RabbitMQ worker.

## Review architecture

A signed GitHub pull request event reserves quota, creates a review for the revision and records a RabbitMQ outbox entry in one transaction. The worker fetches the diff and uses the pipeline selected for that review, including on retries.

**The default pipeline is legacy** (`REVIEW_PIPELINE=legacy`). It uses a single prompt and posts a summary comment on GitHub.

To opt into the seven-node LangGraph pipeline, set `REVIEW_PIPELINE=graph` and restart the worker. New reviews rank changed hunks, retrieve related snippets from a ready index when available and ask five specialists for findings. The graph checks line anchors before posting inline comments and can fall back to a summary.

The graph evaluation used **automatic scoring on synthetic fixtures with no human validation**. See [pipeline design and evaluation limits](docs/ai-pipeline.md).

## Local demo

The [dashboard demo](DEMO.md) uses seeded data and a simulated contribution calendar. Set `REVIEW_DISABLED=true` to prevent new pull request reviews during the demo.

## Security

The [security audit](docs/security-audit.md) lists final findings, regression tests and known limitations. Verification covers local and CI checks. **No production deployment has been verified.**

## Verify a clean checkout

Use Node.js 24, npm, and a running Docker engine using Linux containers. On Windows start Docker Desktop first. The first run needs network access for npm packages, Prisma engines, the RabbitMQ, Mailpit and Postgres container images and the build-time Google font.

From the repository root, copy `.env.example` to `.env` (`cp .env.example .env` on Linux/macOS or `Copy-Item .env.example .env` in PowerShell). The example supplies disposable build settings. Run these commands in order:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Install generates the Prisma client and configures Git hooks. Typecheck generates Next.js route types first. Vitest starts an isolated Postgres container, applies the committed migrations, exercises the database, and removes the container. Use `npm run test:watch` during development or `npm run test:coverage` for a coverage report.

## Run the application

For live features, configure a PostgreSQL database and replace the example values with credentials for GitHub OAuth, Gemini, Pinecone and Polar. Generate a private random Better Auth secret (at least 32 characters). Set the public URL to the origin of your deployment and use that origin for callbacks. Choose the matching Polar server and product ID. Set RABBITMQ_URL for the worker. See [.env.example](.env.example) for variable names. The application validates configuration on startup.

Run `npx prisma migrate deploy` against the intended database, then `npm run dev`. Open [localhost:3000](http://localhost:3000). For a production build use `npm run build` followed by `npm start`.

For local services run `docker compose up --build -d` from the configured checkout. The worker applies migrations to the Compose database. Match the web app’s database URL to the local password and loopback port configured in Compose. Use separately provisioned credentials from your secret manager for hosted services. With hosted services run `npm run worker` on a long-running host. See [queue operation and recovery](docs/queue.md).

## Existing connections

Before enabling the signed GitHub receiver, set a private random `GITHUB_WEBHOOK_SECRET` of at least 32 characters, apply migrations with `npx prisma migrate deploy`, and run `npm run migrate:hooks -- --apply` with deployment credentials. The script updates hooks matching the configured callback URL and reports failed repositories for retry. Deploy the receiver and start the worker. Redeliver PR webhooks that failed during the transition.

Set `SMTP_URL` and `SMTP_FROM` to a working mail transport for Better Auth email-change confirmations. Reconcile existing subscriptions after migration to populate their paid-through dates.

Preview hook updates with `npm run migrate:hooks` and entitlement changes with `npm run reconcile:billing`. Both accept `--dry-run` (default). Pass `-- --apply` to the corresponding npm command to write the displayed changes. Each command reads provider state. Billing skips customers whose external ID cannot establish ownership, including legacy customers without one. Verify those identities separately before retrying. GitHub masks hook secrets, so preview lists every matching callback that would be rotated.

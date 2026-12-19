# PRism

PRism reviews GitHub pull requests and gives developers an evidence-based reviewer brief. Authors can ask for private feedback on a draft, and teams can see which findings carry forward after a push.

## What you can do

| Workflow            | What PRism shows                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Automatic review    | Review progress, a brief, evidence coverage, and the exact GitHub comment or inline review                         |
| On-demand review    | Request the current commit from the dashboard and reuse a matching review                                          |
| Private pre-review  | Get feedback on a PR you authored in a connected repository, visible only in your PRism dashboard                  |
| Finding follow-up   | Compare completed revisions in the same review mode and see **New**, **Still present**, and **Needs another look** |
| Repository controls | Pause automatic reviews, skip drafts until ready, and see why a revision was skipped                               |

## Architecture

GitHub webhooks and dashboard requests converge on a revision-aware reservation in PostgreSQL. A transactional outbox sends work to RabbitMQ. The worker fetches the pinned PR revision, retrieves available repository context, and runs either the default single-prompt Gemini review or the optional checkpointed LangGraph pipeline. Public results go to GitHub. Private jobs complete in the dashboard.

**Stack** · TypeScript, React, Next.js App Router, Tailwind CSS, Node.js, PostgreSQL, Prisma, RabbitMQ, Gemini, Pinecone, LangGraph, Docker, GitHub Actions

[Architecture and trade-offs](docs/architecture.md) · [Evaluation evidence](evals/README.md) · [CI runs](https://github.com/priyanshu911chaudhary-prog/PRism-CodeReviewPlatform/actions)

## Run the local demo

Use Node.js 24 and Docker with Linux containers. Copy `.env.example` to `.env`, start a disposable PostgreSQL database, and follow the [seeded dashboard walkthrough](DEMO.md). The demo uses sample reviews and simulated contribution data.

To verify the checkout, run:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Tests that need Postgres or RabbitMQ start disposable containers. The Next.js build fetches the Outfit font.

## Operations

- [Production deployment and service configuration](docs/deployment.md)
- [Migrations and historical cutovers](docs/migrations.md)
- [Queue health, retries, and dead-letter replay](docs/queue.md)
- [Security audit and verification scope](docs/security-audit.md)

Review coverage describes the evidence supplied to PRism. The archived evaluation uses synthetic fixtures and automated scoring. Production deployment is pending.

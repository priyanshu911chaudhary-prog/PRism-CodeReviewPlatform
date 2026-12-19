# Production deployment

PRism needs a public Next.js web service and a long-running private Node.js worker. Start with one web instance and one worker. Use an HTTPS reverse proxy or load balancer and managed data services. One AWS layout uses ECS for web and worker, an Application Load Balancer for HTTPS, RDS PostgreSQL, Amazon MQ for RabbitMQ, and Secrets Manager. The repository also includes Docker images for a Node.js host behind Nginx.

## Provision the services

| Service    | Production configuration                                                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web        | Use the same release commit as the worker. Set `NEXT_PUBLIC_APP_BASE_URL` to the final HTTPS origin at build and runtime, and `NEXT_PUBLIC_DEMO_MODE=false`. Forward the original host and scheme and preserve streaming at the reverse proxy.                                                               |
| Worker     | Keep it private and running continuously. Set `RABBITMQ_URL` and monitor `GET /health` on `WORKER_HEALTH_PORT`. Use the configured worker stop grace period when choosing a host or orchestrator.                                                                                                            |
| PostgreSQL | Provision a dedicated database, take backups, and confirm a restore path. Configure provider-required TLS and restrict connections to the web, worker, and migration runner. Use the migration connection provided by the database host, typically the direct endpoint.                                      |
| RabbitMQ   | Use a dedicated RabbitMQ 4.x broker or vhost over AMQPS. Verify quorum queues, publisher confirms, queue arguments, and at-least-once dead-lettering work with the broker's policies. Keep management access private.                                                                                        |
| GitHub     | Create a separate production OAuth app. Set the homepage to the app origin and the callback to `https://YOUR-HOST/api/auth/callback/github`. The application requests `repo` and the connecting account needs hook-management access on each repository. GitHub sends signed JSON to `/api/webhooks/github`. |
| Gemini     | Use a dedicated project/key with spend limits and quota monitoring. Verify the account can call the generation and embedding models used by the release. Test latency with representative diffs.                                                                                                             |
| Pinecone   | Create a production-only dense cosine index with 3,072 dimensions. Set `PINECONE_INDEX_NAME` and the matching project key. Use a separate staging index.                                                                                                                                                     |
| Polar      | Set `POLAR_SERVER=production`, provision the matching product, and set the success URL to the app's `/success`. Configure the endpoint `/api/polar/webhooks` for `customer.created`, `subscription.active`, `subscription.updated`, `subscription.canceled`, and `subscription.revoked`.                     |
| SMTP       | Configure authenticated SMTP with a verified `SMTP_FROM`. Verify email-change confirmation delivery in staging.                                                                                                                                                                                              |

Use [.env.example](../.env.example) as the variable inventory. Put runtime secrets in the host's secret manager. Generate distinct Better Auth and GitHub webhook secrets of at least 32 characters. Keep staging and production databases, OAuth apps, webhook signing secrets, and provider billing configuration separate.

Provider references: [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting), [RabbitMQ quorum queues](https://www.rabbitmq.com/docs/quorum-queues), [Amazon MQ compatibility](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/rabbitmq-4.html), [Better Auth GitHub setup](https://better-auth.com/docs/authentication/github), and [Polar webhooks](https://polar.sh/docs/integrate/webhooks).

## Build locally

```sh
docker build -f Dockerfile.web --build-arg NEXT_PUBLIC_APP_BASE_URL=https://YOUR-HOST -t prism-web:release .
docker build -f Dockerfile.worker -t prism-worker:release .
```

The web image builds from disposable example values and receives real secrets at runtime. Build a separate web image for an environment with a different public origin. The worker image supplies the runtime and Prisma CLI. Local [Compose](../docker-compose.yml) runs dependencies and a development worker. Its loopback ports and local credentials are for development.

## Release sequence

1. Verify CI and the same release commit on staging. Check private review visibility, two revisions of a draft, a public review with an exact GitHub link, one billing sandbox flow, and email delivery.
2. Back up Postgres. Schedule a maintenance window when migrating from an older build with a different review key or queue topology. Stop accepting new work and let active jobs drain, then stop the old web and worker.
3. Apply migrations once against the intended database, using the release's worker image and runtime secrets. For a Docker host, the command is `docker run --rm --env-file /secure/path/prism.env prism-worker:release ./node_modules/.bin/prisma migrate deploy`. On a managed orchestrator, run the same command as a one-off task. Verify `prisma migrate status`.
4. Start the worker and check its private `/health` and broker consumers. Start the web service behind HTTPS and verify `/login` plus the OAuth callback. If existing hooks are moving, inspect the [migration guide](migrations.md) and preview hook and entitlement reconciliation before applying either. Reconnect or migrate hooks explicitly if the old webhook URL differs.
5. Run a controlled production smoke test with a dedicated repository. Check GitHub delivery acceptance, queue progress, final dashboard status, private results with no GitHub posts, and a deliberate public review. Verify provider delivery dashboards.

## Operate and recover

- Watch the oldest unpublished outbox age, queue ready and unacknowledged counts, dead letters, generation failure rates, database storage and connections, and provider spend. Use [queue recovery](queue.md) for targeted replays.
- Keep the public web listener behind the proxy. Allow provider callbacks and preserve their raw request bodies. Publish the worker port only to internal health checks.
- Use `REVIEW_DISABLED=true` to stop new review intake. Existing jobs and indexing are separate. Stop or drain the worker when pausing existing work.
- Treat rollback across the private review migration as a database-and-application recovery. Keep the old images and a matching backup. Do not restart an old worker against the new private job topology. Prefer a compatible forward fix when the current database contains new writes.

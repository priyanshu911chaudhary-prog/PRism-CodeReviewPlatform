# Review and indexing workers

The web process accepts signed GitHub deliveries even while RabbitMQ is offline. It returns HTTP 202 after PostgreSQL commits the receipt and all eligible reservations. One GitHub repository connected by two users produces one review and one charge **per connection** for a PR head. Replayed deliveries and distinct deliveries for the same revision reuse the existing job. An exhausted connection gets no job or charge.

```mermaid
flowchart LR
  Hook[Signed PR webhook] --> Tx[Receipt + quota + QUEUED review + outbox]
  Connect[Connect repository] --> IndexTx[Connection + index outbox]
  Tx --> Relay[PostgreSQL outbox relay]
  IndexTx --> Relay
  Relay -->|persistent ID message| Exchange[RabbitMQ direct exchange]
  Exchange --> Review[generate-review]
  Exchange --> Index[index-repo]
  Review --> State[Fetch → retrieve → generate → post]
  State --> Comment[GitHub comment + stored ID + DONE]
  Index --> Vectors[Pinecone upsert + indexedAt]
  Review --> Retry[TTL retry queues]
  Index --> Retry
  Retry -->|dead-letter after delay| Exchange
  Review -->|final failure| DLQ[Per-job dead-letter queue]
  Index -->|final failure| DLQ
```

## Run

Use a **long-running host** for the worker. Vercel serverless can host the Next.js web application. The worker needs a persistent AMQP connection, a polling relay and time to drain active jobs. With a configured database and broker, run `npx prisma migrate deploy` and `npm run worker`. Point the web app and worker at the same Postgres database. Configure provider credentials only on services that use them.

For local development copy `.env.example` to `.env`, configure live providers as needed, then run `docker compose up --build -d`. Compose uses persistent volumes and local-only ports for Postgres, RabbitMQ management (15672), AMQP (5672) and worker health (8081). The local management login is `prism` / `prism`. Supply private credentials and TLS for hosted infrastructure. The Compose worker applies migrations on startup.

| Setting              |               Default | Purpose                                                                                       |
| -------------------- | --------------------: | --------------------------------------------------------------------------------------------- |
| `RABBITMQ_URL`       | amqp://localhost:5672 | Worker broker URL. Use amqps for TLS.                                                         |
| `QUEUE_PREFETCH`     |                     4 | Maximum outstanding deliveries per consumer. Each worker registers two consumers.             |
| `QUEUE_MAX_ATTEMPTS` |                     5 | Initial delivery plus delayed attempts.                                                       |
| `QUEUE_RETRY_MS`     |                  1000 | First delay. Each successive delay doubles.                                                   |
| `WORKER_HEALTH_PORT` |                  8081 | GET /health returns 200 once the relay can poll PostgreSQL and both consumers are registered. |

## Delivery and recovery

The relay locks one due row using `FOR UPDATE SKIP LOCKED`. It publishes with mandatory routing and a publisher confirm, then records `publishedAt`. Failed sends leave the row pending with an attempt count, a safe error, and its next eligible time. A crash between confirmation and local commit can deliver twice. Monitor unpublished row ages, relay errors, worker health, and the ready/unacknowledged counts on `prism.*` queues. Multiple worker processes can share one database and broker.

The direct exchange `prism.jobs` routes persistent messages containing only `{"id":"…"}`. The job selects the durable quorum queue. Retry queues use TTL and at-least-once dead-lettering back to the job queue. Consumers confirm the transfer before acknowledging the original message. Final failures go to `prism.generate-review.dead` or `prism.index-repo.dead`. Duplicate dead letters are possible if a transfer succeeds and the consumer loses its connection. Errors recorded against jobs identify the failing operation without storing provider request headers or credentials.

Review stages use the existing status field. FETCHING persists metadata and diff. RETRIEVING persists the matched snippets. GENERATING persists the draft. POSTING rechecks the connection and live SHA, searches for the authenticated author's hidden job marker, then updates or creates the comment. DONE records the comment ID. Historical POSTED rows still count as completed. Terminal failure or supersession refunds the reservation once. Disconnect cascades the review history; a later message for a deleted connection or job is acknowledged. Temporary diff and retrieval data are cleared on terminal transitions.

Delivery is at least once. Row locks serialize duplicate stage execution; external work can repeat if a process dies before a checkpoint commits. Comment markers recover a remote write whose database commit was lost. Indexing retries upserts with stable vector IDs and records completion on the connection. Model or embedding calls interrupted before commit may incur repeated provider charges.

## Maintenance

Pause webhook and connect traffic before draining. Wait until unpublished outbox rows, main and retry queue depths and unacknowledged counts reach zero. Inspect and retain dead letters separately. SIGTERM cancels consumers, lets active jobs finish, flushes acknowledgements and closes AMQP. A hard stop returns unacknowledged deliveries to RabbitMQ. Give the process enough shutdown time for the longest index job. Broker loss triggers reconnect with backoff.

Inspect the review or repository by the ID in a dead letter. Terminal rows intentionally ignore duplicate messages. Repair the cause before scheduling new work; a terminally failed review has already refunded its quota. Never republish a refunded review as a new charge outside the reservation transaction. Changing queue TTLs requires draining and recreating the affected retry queues because RabbitMQ checks declaration arguments.

The migration adds outbox intents for existing connections and unfinished reviews. Allow capacity for a one-time reindex. The GitHub hook rotation command and delivery receipts continue to use the existing signing secret. See [the database rollout instructions](migrations.md).

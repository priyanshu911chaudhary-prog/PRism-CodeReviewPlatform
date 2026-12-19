# Architecture

## From request to result

```mermaid
flowchart LR
    GitHub["GitHub webhook"] --> Web["Next.js dashboard and API"]
    Author["Dashboard request"] --> Web
    Web --> Pg["PostgreSQL: receipts, quota, review, outbox"]
    Pg --> Relay["Outbox relay"]
    Relay --> Rabbit["RabbitMQ quorum queues"]
    Rabbit --> Worker["Node.js worker"]
    Worker --> Model["Gemini review or LangGraph"]
    Worker --> Pinecone["Pinecone snapshot context"]
    Worker --> Pg
    Worker -->|"Public review only"| GitHub
    Pg --> Dashboard["Dashboard status and finding follow-up"]
```

- **Intake.** The webhook validates the signed raw request and persists a delivery receipt. Dashboard requests validate the session, repository ownership, and actual PR head. Private requests also check the GitHub author.
- **Durability.** Postgres serializes quota reservation per repository and deduplicates each PR revision per review mode. The review and queue intent commit together. The relay waits for broker confirmation. The worker persists checkpoints and can resume after retried delivery.
- **Retrieval.** The worker indexes a pinned repository snapshot. It filters and scans eligible source before embedding. A review uses a ready snapshot scoped to that repository connection when available, and otherwise uses the diff.
- **Generation.** The default legacy pipeline makes one generation request. The optional LangGraph pipeline classifies changed hunks, retrieves related context, runs specialist analysis, and validates findings against reviewed lines. Each result records available evidence and limitations.
- **Delivery.** Public jobs check the commit before posting and recover tracked GitHub posts across retries. A separate private queue path completes without calling GitHub publication. Results stay scoped to the dashboard account.
- **Follow-up.** The details page compares structured findings from completed revisions of the same PR and mode. It uses source anchors and the finding explanation. An older finding without a confirmed match needs another look.

## Where to start in the code

| Concern                                  | Source                                      |
| ---------------------------------------- | ------------------------------------------- |
| Webhook and dashboard entry points       | [src/app](../src/app)                       |
| Quota, job reservation, and publication  | [src/modules/ai/lib](../src/modules/ai/lib) |
| Broker, outbox, and recovery             | [src/lib/queue](../src/lib/queue)           |
| Worker lifecycle and pipelines           | [src/worker](../src/worker)                 |
| History, privacy, and finding comparison | [src/modules/review](../src/modules/review) |
| Schema and migration history             | [prisma](../prisma)                         |

## Design decisions

Postgres owns workflow state and RabbitMQ owns delivery. Retries therefore reuse a job ID and persisted state. The legacy pipeline remains the default to limit model calls. The graph adds evidence selection and inline findings through a larger analysis workflow. Compare quality and cost using the [archived evaluation](../evals/README.md), whose labels and scores come from synthetic fixtures and automated scoring.

Private pre-review limits visibility and publication. The model and vector services still process the code used by configured workflows. Confirm provider data-handling terms before connecting a production organization.

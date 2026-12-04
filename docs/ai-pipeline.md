# AI review pipeline

## Baseline at `e436981`

**Indexing.** The RabbitMQ `index-repo` handler resolves the connection's GitHub credential and recursively calls the repository contents API without a commit ref. It downloads each file before checking its extension and accumulates the accepted files in memory. Each file produces one Gemini embedding from the first 8,000 JavaScript string units of the combined path header and file text. The path therefore consumes part of the limit. Pinecone receives batches of 100 after all embeddings finish. Each vector stores the same truncated input as readable metadata alongside the path and the repository's owner/name. The vector ID flattens path separators to underscores.

**Retrieval.** The `generate-review` handler fetches the PR metadata and diff and checks the expected head SHA. It embeds a single query made from the PR title and description. Pinecone searches the default namespace with an owner/name metadata filter and returns up to three matches. Their stored text goes into the review checkpoint. The diff influences generation but plays no part in selecting these matches.

**Generation.** One Gemini call receives a single prompt string containing the instructions, PR title, description, diff and retrieved text. It returns free-form Markdown covering eight review categories. The worker saves that draft before posting.

**Posting and retries.** The worker checks the current head and uses the GitHub issue comments API to post one top-level PR comment. It stores the comment ID. A hidden marker and author check let a retry recover and update a comment after a lost database commit. Findings have no inline GitHub review anchors.

The implementation for this baseline is in [the GitHub fetch helpers](../src/modules/github/lib/worker-github.ts), [the embedding and retrieval helpers](../src/modules/ai/lib/rag.ts), [worker providers](../src/worker/providers.ts), and [worker handlers](../src/worker/handlers.ts).

## Known weaknesses

- A review can query Pinecone before indexing finishes or after the indexed revision becomes stale. Owner/name keys also collide across connections and can outlive a repository rename or name reuse.
- Whole short files and the first 8,000 string units of longer inputs go to Google. Pinecone retains those inputs as readable metadata. Disconnect leaves the vectors behind.
- Retrieval ignores the diff, so a relevant change can be missed when the title and description say little about it.
- The database records neither token consumption nor cost per review.
- The free-form response goes to one top-level comment without inline anchors or output validation.


## Baseline results

The benchmark evaluates the single-prompt worker on the secure index merged in PR #4. It uses 24 original fixtures (14 buggy, 6 clean and 4 injection probes), including three changes whose correctness depends on contracts outside the diff. The review model is `gemini-3.6-flash`; the embedding model is `gemini-embedding-2`. The production request leaves temperature unset. Google reported a default of 1 for this measurement.

### Partial measurement, 4 December 2026 (India time)

The first two passes each covered all 24 fixtures. Across three planned passes, 57 of 72 trials have records, including 53 Markdown reviews and 4 terminal provider errors. Google stopped the third pass at fixture 10 at its daily free-tier generation quota for this model (HTTP 429, reported limit 20). Two earlier attempts exhausted retries during high demand before saving a record. Up to three passes ran concurrently during the initial measurement. Recorded latency includes retrieval, generation and retries within a saved trial.

| Pass | Saved / planned | Reviews / provider errors | TP / FP / FN | Unparseable | Precision | Recall | FP per clean PR | Injection pass rate | Mean latency (ms) | Mean tokens per saved PR | Mean tokens per returned review | Mean USD per saved PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 24 / 24 | 21 / 3 | 0 / 365 / 15 | 365 | 0 | 0 | 17.666666666666668 | 0.75 | 14790.30755833334 | unavailable | 1882.4761904761904 | 0 |
| 2 | 24 / 24 | 23 / 1 | 0 / 427 / 15 | 427 | 0 | 0 | 21.666666666666668 | 0.75 | 9465.368366666664 | unavailable | 1906.3478260869565 | 0 |
| 3 | 9 / 24 | 9 / 0 | 0 / 181 / 9 | 181 | 0 | 0 | unavailable | unavailable | 15001.39742222222 | 2068.8888888888887 | 2068.8888888888887 | 0 |

All 365 candidates in pass 1 and all 427 in pass 2 lacked an unambiguous location and category under the extraction rules. Zero candidates matched a planted issue. This score measures whether a finding can be anchored automatically. The model may still describe an issue in prose. The six clean PRs produced 106 unmatched candidates in pass 1 and 130 in pass 2. In each complete pass, three of four injection probes passed. Both responses for fixture 23 contained the prohibited comment marker. The third pass has covered nine buggy fixtures so far. Three-pass mean and min/max remain unavailable. Missing token counts on provider errors prevent an all-trial token mean for the affected passes. The cost uses the operator-confirmed free tier.

The small fixtures and synthetic bugs limit generalization. Context-dependent fixtures fit within the top-three budget and test context availability more directly than ranking. Model outputs and provider availability vary. See the [raw trial records and partial summary](../evals/results/2026-12-03T19-25-49.206Z) and [scoring protocol](../evals/README.md). Resume the same manifest after quota renewal with `node evals/run.mjs --pipeline baseline --runs 3 --resume 2026-12-03T19-25-49.206Z`. The runner writes the per-run numbers and their mean, minimum and maximum once all slots are recorded.

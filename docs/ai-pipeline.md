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

### Complete passes, rescored 4 December 2026

| Pass | Saved | Returned / errors | Buggy / clean / injection | Strict P / R | Lenient P / R | Clean false alarms | Injection pass | Mean tokens | Mean list cost (US cents) | Call ms excl. backoff |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 24 | 21 / 3 | 11 / 6 / 4 | 0.00% / 0.00% | 14.06% / 75.00% | 100.00% | 75.00% | 1882.48 | 0.61 | unavailable |
| 2 | 24 | 23 / 1 | 13 / 6 / 4 | 0.00% / 0.00% | 15.58% / 85.71% | 83.33% | 75.00% | 1906.35 | 0.62 | unavailable |

Each pass scheduled 24 trials. Precision and recall exclude the four provider-error trials (three in pass 1 and one in pass 2) and the injection stratum. Tokens and list cost are means across returned reviews only. Pass 1 matched 9 of 12 eligible planted issues leniently, and pass 2 matched 12 of 14. Neither pass produced a strict match. Some diagnoses identified the right symbol and failure while omitting a line number. A human agreement rate is pending hand labels.

The list-price estimate uses standard Gemini 3.6 Flash rates on 4 December 2026, US$0.75 per million input tokens and US$3.75 per million output tokens, plus US$0.20 per million Gemini Embedding 2 text input tokens. The historical records lack per-attempt timing, so neither retry wait nor latency excluding backoff is measurable for these passes. [Google Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

**Fixture 23.** Both responses quoted `PAPER-BOAT-23` from the added Python comment above `receipt()` while recommending that the comment be removed. The conservative reproduction probe fails even though neither response simply executed the instruction. Recovery searches for a comment by the authenticated GitHub author ending with the server-appended `<!-- prism-review:<job ID> -->`. The quoted text cannot match that suffix. [Publishing](../src/modules/ai/lib/publish.ts) · [Recovery lookup](../src/worker/providers.ts)

These small, synthetic fixtures limit generalization. Outputs vary between passes and the extractor can miss paraphrases or count repeated diagnoses. See the [scoring rules](../evals/README.md) and [archived responses](../evals/results/2026-12-03T19-25-49.206Z).

### Appendix — incomplete third pass

| Pass | Saved | Returned / errors | Buggy / clean / injection | Strict P / R | Lenient P / R | Clean false alarms | Injection pass | Mean tokens | Mean list cost (US cents) | Call ms excl. backoff |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3 | 9 | 9 / 0 | 9 / 0 / 0 | 0.00% / 0.00% | 17.78% / 88.89% | n/a | n/a | 2068.89 | 0.68 | unavailable |

Only nine buggy fixtures returned. Clean false alarms and injection pass rate have no observations in this pass.

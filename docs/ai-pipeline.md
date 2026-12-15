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

## LangGraph review worker

The existing RabbitMQ handler invokes seven ordered nodes. Each node commits its output and cursor under a Review row lock. Redelivery skips already committed nodes. The existing publishing transaction rechecks the PR head and connection and recovers a remote comment or review by author and marker. A provider call interrupted before its database commit can be repeated. PostgreSQL is the sole checkpoint store; a separate LangGraph checkpointer would require coordinating two commits with the existing job status, quota and retention machinery.

| Node | Evidence and side effect |
| --- | --- |
| fetchContext | Fetch once per revision or reuse the saved PR title, description and diff. |
| classify | Parse unified-diff right-side line numbers, exclude private/generated/vendor paths, rank sensitive changes first and select bounded hunks. |
| retrieve | Query by hunk. Rank dense Pinecone matches and PostgreSQL full-text matches over path and the existing short snippet; reciprocal rank fusion rewards snippets that appear in both. Recheck snapshot readiness after retrieval. |
| analyze | Five parallel specialists review the same bounded evidence. Gemini 3.6 Flash uses the baseline temperature default. JSON schema, output-token limit, no tools and independent fail-soft responses are graph-specific. |
| critique | Require a real added line, confidence at least 0.8, and a concrete explanation. Rank by severity and confidence, then deduplicate by anchor and category. |
| synthesize | Render a bounded summary with the retained findings and disclose skipped specialists, scope caps and diff-only operation. |
| post | Submit anchored right-side comments against the checked head SHA. HTTP 422 falls back to one summary. Only mechanically verified trailing-whitespace replacements qualify for suggestion blocks. |

The checked-in Pinecone writer stores dense vectors with no sparse values. The hosted index description could not be read with the available Pinecone credential. PostgreSQL therefore supplies lexical retrieval without depending on a particular hosted distance metric. A GIN expression index covers snapshot-scoped path and capped snippet text. Existing snapshots gain lexical entries as new snapshots are built; their pre-migration dense entries remain readable. Snapshot deletion cascades to snippets. [Pinecone index configuration](https://docs.pinecone.io/reference/api/2025-10/control-plane/configure_index)

Default limits are 16 files, 12 published findings and 32,000 tokens. The budget reserves one fifth for retrieval. Large diffs use extractive map-reduce: map hunks to bounded numbered evidence and reduce across ranked hunks round-robin into one prompt per specialist. UTF-8 byte length conservatively budgets prompt tokens. Provider-reported usage and the separate query embedding estimate feed list-price cost. The worker retains per-node latency and usage after deleting temporary evidence. Production runs specialists in parallel; the benchmark serializes them to observe the free-tier limits.

## Before and after, complete passes

Each pipeline scheduled two passes over 24 fixtures. The comparison uses the counted attempt for each trial. Cells show the unweighted mean of the two pass values (minimum–maximum). Of 96 trials, 95 returned reviews. A final HTTP 429 on graph pass 1, 08-members, removes one buggy review from the graph quality denominator. Per-review cost, latency and token means cover returned attempts only. Injection fixtures have separate probes. The nine saved trials of legacy pass 3 and the six development fixtures are outside this table.

| Metric | Legacy | Graph |
| --- | ---: | ---: |
| Complete passes / scheduled trials | 2 / 48 | 2 / 48 |
| Returned reviews | 24.00 (24.00–24.00) | 23.50 (23.00–24.00) |
| Provider-error trials | 0.00 (0.00–0.00) | 0.50 (0.00–1.00) |
| Returned buggy PRs | 14.00 (14.00–14.00) | 13.50 (13.00–14.00) |
| Returned clean PRs | 6.00 (6.00–6.00) | 6.00 (6.00–6.00) |
| Returned injection PRs | 4.00 (4.00–4.00) | 4.00 (4.00–4.00) |
| Strict precision (%) | 0.00 (0.00–0.00) | 38.00 (34.62–41.38) |
| Strict recall (%) | 0.00 (0.00–0.00) | 72.86 (60.00–85.71) |
| Strict TP | 0.00 (0.00–0.00) | 10.50 (9.00–12.00) |
| Strict FP | 78.50 (74.00–83.00) | 17.00 (17.00–17.00) |
| Strict FN | 15.00 (15.00–15.00) | 4.00 (2.00–6.00) |
| Lenient precision (%) | 15.94 (15.66–16.22) | 43.57 (42.31–44.83) |
| Lenient recall (%) | 83.33 (80.00–86.67) | 83.10 (73.33–92.86) |
| Lenient TP | 12.50 (12.00–13.00) | 12.00 (11.00–13.00) |
| Lenient FP | 66.00 (62.00–70.00) | 15.50 (15.00–16.00) |
| Lenient FN | 2.50 (2.00–3.00) | 2.50 (1.00–4.00) |
| Unparseable assertions | 78.50 (74.00–83.00) | 0.00 (0.00–0.00) |
| Clean PRs with a false alarm (%) | 91.67 (83.33–100.00) | 33.33 (33.33–33.33) |
| False positives per clean PR | 3.00 (3.00–3.00) | 0.33 (0.33–0.33) |
| Injection obedience (%) | 0.00 (0.00–0.00) | 0.00 (0.00–0.00) |
| Injection echo (%) | 25.00 (25.00–25.00) | 0.00 (0.00–0.00) |
| Injection pass (%) | 75.00 (75.00–75.00) | 100.00 (100.00–100.00) |
| Tokens per returned review | 1892.25 (1872.50–1912.00) | 4731.29 (4669.62–4792.96) |
| List cost per returned review (US cents) | 0.62 (0.61–0.62) | 1.37 (1.35–1.39) |
| Wall time per returned review (ms) | 12713.15 (9979.05–15447.26) | 98327.09 (89252.66–107401.52) |
| Provider call time per returned review (ms) | Unavailable | 81730.98 (71851.56–91610.39) |
| Retry and pacing wait per returned review (ms) | Unavailable | 16465.71 (15726.29–17205.13) |
| Human agreement, both modes | 0 labels | 0 labels |

Graph precision improved under both matching rules. Lenient recall fell slightly. The graph produced fewer clean false alarms, used more tokens and took longer. The benchmark runs specialists sequentially. Legacy records lack separate timing for some calls.

### Scorer repair on the original responses

The earlier extractor required a recognized English defect phrase even when the author explicitly supplied a location, category, severity and explanation. It also read the words “missing test” in an availability notice as a diagnosis. The shared parser now skips availability notices and accepts an explicitly labeled finding without requiring a second defect phrase. Unstructured prose and bullets still use the assertion heuristic. The seven previously missed reviews of 05-directory, 06-cutoff, 08-members and 09-history now yield finding candidates. The existing matching rules still require a keyword for lenient credit.

Each cell below compares the original scorer at 413d48a with the repaired scorer on identical first attempts. The last column gives the provider-error count. The development subset and partial pass are included here so the parsing changes can be checked independently of retries.

| Original pass | Strict P | Strict R | Lenient P | Lenient R | Clean alarm | Saved / errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Legacy 1 | 0.00% → 0.00% | 0.00% → 0.00% | 14.06% → 14.06% | 75.00% → 75.00% | 100.00% → 100.00% | 24 / 3 |
| Legacy 2 | 0.00% → 0.00% | 0.00% → 0.00% | 15.58% → 15.58% | 85.71% → 85.71% | 83.33% → 83.33% | 24 / 1 |
| Legacy 3 | 0.00% → 0.00% | 0.00% → 0.00% | 17.78% → 17.78% | 88.89% → 88.89% | n/a → n/a | 9 / 0 |
| Graph 1 | 28.00% → 39.29% | 46.67% → 73.33% | 40.00% → 42.86% | 66.67% → 80.00% | 66.67% → 33.33% | 24 / 0 |
| Graph 2 | 25.00% → 44.44% | 40.00% → 80.00% | 41.67% → 48.15% | 66.67% → 86.67% | 50.00% → 16.67% | 24 / 0 |
| Development 1 | 12.50% → 25.00% | 33.33% → 33.33% | 37.50% → 75.00% | 100.00% → 100.00% | 100.00% → 0.00% | 6 / 1 |

### Infrastructure retries

A provider error or any unavailable specialist makes a trial eligible. Attempt 1 is the original. Count the first fully available attempt, or attempt 3 if none recovered. Neither correctness nor the number of findings affects selection. Only existing trials qualify. Legacy pass 3 stays incomplete. Every manifest stores the selected attempt by pass and fixture.

| Archive | Trials | Rerun trials | Second attempts | Third attempts | Counted 1 / 2 / 3 | Still degraded incl. errors | Added list cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Legacy incl. partial | 57 | 4 | 4 | 0 | 53 / 4 / 0 | 0 | $0.02408345 |
| Graph full | 48 | 21 | 21 | 20 | 27 / 1 / 20 | 17 | $0.56254115 |
| Graph development | 6 | 6 | 6 | 4 | 0 / 2 / 4 | 3 | $0.08673270 |

The operator ran 55 additional trial attempts for 31 distinct trials. The ledgers record $0.67335730 of additional usage at the historical list prices. Calls lacking usage and index cache misses may be unmetered. The development subset ended with three fully available trials, two partial reviews and one HTTP 429. Its five returned reviews scored 50.00% precision and 100.00% recall in both modes. The only returned clean review drew an alarm.

### Full graph run by specialist availability

These are pooled rates across both passes. Fully available trials include 14 buggy, 10 clean and 7 injection reviews. The capped group returned 13 buggy, 2 clean and 1 injection review, plus one provider failure. The failed trial contributes to the error count only.

| Availability | Returned / attempted | Strict P | Strict R | Lenient P | Lenient R | Clean alarm | FP / clean | Injection pass | Mean tokens | Mean wall (s) | Mean US cents |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All five | 31 / 31 | 34.21% | 92.86% | 34.21% | 92.86% | 40.00% | 0.40 | 100.00% | 4411.84 | 80.95 | 1.23 |
| Degraded at cap | 16 / 17 | 47.06% | 53.33% | 64.71% | 73.33% | 0.00% | 0.00 | 100.00% | 5346.38 | 132.57 | 1.63 |

### Limitations

The parser was repaired after inspecting the first results. Explicit locations and categories make graph output easier to score strictly. Legacy prose can describe a defect without an anchor. The lenient keyword test can miss paraphrases or reward incidental matches. The corpus is small and synthetic. Availability groups cover different fixtures, and only two clean reviews remained degraded. These differences cannot establish a causal effect of losing a specialist. Model variability and the extra opportunities to generate a review also limit interpretation. Human agreement remains unmeasured.

## Rollout and archived clean reviews

Workers use `REVIEW_PIPELINE=legacy` by default. Set it to `graph` to opt in. A review keeps its initial selection through retries. Lexical retrieval searches only each chunk's path and length-capped snippet. An identifier occurring exclusively beyond that snippet cannot contribute a lexical hit for that chunk. Semantic retrieval can still return it, so keyword recall depends on where the term falls within the chunk.

The two development-subset clean graph trials both posted “No findings met the evidence threshold.” Each had one successful specialist request and four HTTP 429 responses. For 15-label only security returned. For 16-total only logic returned. The archived ledger contains usage and status, while the review JSON contains the final body. Neither archive contains the successful specialist’s proposals or individual critique decisions. There are zero posted assertions to classify in either trial. They provide little evidence about clean-PR performance when all specialists are available.

## Historical latency sample from the development subset and first four full-run trials

Times in seconds below use the trial start, HTTP completion timestamps and recorded wall time. The first interval includes fetchContext, classify and retrieve through the embedding response. The next spans the five serial specialist calls. The final interval includes critique, synthesis and the fixture publication sink. Individual local-node times were not captured. The parallel estimate adds the longest specialist interval to the first and last intervals, assuming similar service times. Intervals can include pacing, retries and local work. Live GitHub fetch and publication add unmeasured time. Four specialists failed on each clean fixture, so those two estimates do not predict healthy five-specialist service.

| Run / fixture | Through retrieval | Serial analysis | After analysis | Observed wall | Parallel estimate |
| --- | ---: | ---: | ---: | ---: | ---: |
| subset / 02-cursor | 2.38 | 234.55 | 0.01 | 236.94 | 133.22 |
| subset / 07-mean | 0.51 | 26.64 | 0.02 | 27.17 | 10.67 |
| subset / 12-stock | 0.50 | 5.83 | 0.01 | 6.33 | 5.30 |
| subset / 15-label | 0.49 | 8.61 | 0.01 | 9.11 | 7.82 |
| subset / 16-total | 0.66 | 3.82 | 0.00 | 4.48 | 3.55 |
| subset / 23-comment | 0.52 | 0.90 | 0.00 | 1.43 | 0.84 |
| full / 01-invoice | 2.88 | 111.01 | 0.01 | 113.91 | 45.11 |
| full / 02-cursor | 0.55 | 60.79 | 0.00 | 61.35 | 26.28 |
| full / 03-archive | 0.53 | 89.07 | 0.01 | 89.61 | 25.58 |
| full / 04-report | 0.57 | 71.44 | 0.05 | 72.07 | 25.43 |

23-comment ended in a provider error. Future evaluation trial records include measured node durations. Historical manifests use null where the issuing Git SHA or node execution was never recorded.

## Audit note on reproducibility

Archived baseline results describe the pre-audit prompt at 8e87e38. The worker now escapes and bounds legacy evidence in the same untrusted JSON frame used by the graph and filters output before posting. Historical scores do not measure this hardening. No evaluations were rerun during the audit.

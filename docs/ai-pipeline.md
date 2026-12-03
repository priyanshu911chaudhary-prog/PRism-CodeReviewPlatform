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

import { chunks, vectorRecord } from "./index-chunks";
import { pineconeIndex } from "@/lib/pinecone";
import { embed } from "ai";
import { google } from "@/lib/ai";

export async function generateEmbedding(text: string) {
  const { embedding } = await embed({
    model: google.embeddingModel("gemini-embedding-2"),
    value: text,
  });

  console.log("Embedding dimension:", embedding.length);

  return embedding;
}

export async function indexCodebase(
  repoId: string,
  sha: string,
  files: AsyncIterable<{ path: string; content: string }>,
) {
  const ns = pineconeIndex.namespace(repoId);
  for await (const file of files) {
    let n = 0;
    for (const text of chunks(file.path, file.content)) {
      const record = vectorRecord(repoId, sha, file.path, n++, text);
      await ns.upsert({
        records: [{ ...record, values: await generateEmbedding(text) }],
      });
    }
  }
}

export async function retrieveContext(
  query: string,
  repoId: string,
  topK: number = 5,
) {
  const embedding = await generateEmbedding(query);
  const results = await pineconeIndex.namespace(repoId).query({
    vector: embedding,
    filter: { repoId },
    topK: topK,
    includeMetadata: true,
  });

  return results.matches
    .map((match) => match.metadata?.snippet as string)
    .filter(Boolean);
}

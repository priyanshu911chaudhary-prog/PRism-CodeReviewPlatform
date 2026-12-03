import { retryRateLimit } from "./index-retry";
import { pineconeIndex } from "@/lib/pinecone";
import { embed } from "ai";
import { google } from "@/lib/ai";

export async function generateEmbedding(text: string) {
  const { embedding } = await retryRateLimit(() =>
    embed({
      model: google.embeddingModel("gemini-embedding-2"),
      value: text,
      maxRetries: 0,
    }),
  );

  console.log("Embedding dimension:", embedding.length);

  return embedding;
}

export async function retrieveContext(
  query: string,
  repoId: string,
  ns: string,
  commitSha: string,
  topK: number = 5,
) {
  const embedding = await generateEmbedding(query);
  const results = await pineconeIndex.namespace(ns).query({
    vector: embedding,
    filter: { repoId, commitSha },
    topK: topK,
    includeMetadata: true,
  });

  return results.matches
    .map((match) => match.metadata?.snippet as string)
    .filter(Boolean);
}

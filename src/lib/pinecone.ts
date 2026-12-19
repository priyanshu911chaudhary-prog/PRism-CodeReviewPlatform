import { env } from "@/env";
import { Pinecone } from "@pinecone-database/pinecone";

export const pinecone = new Pinecone({
  apiKey: env.PINECONE_API_KEY,
});

export const pineconeIndex = pinecone.Index(env.PINECONE_INDEX_NAME);

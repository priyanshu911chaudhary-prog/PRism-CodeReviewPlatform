ALTER TABLE review ADD COLUMN "githubReviewId" BIGINT,
 ADD COLUMN "graphState" JSONB, ADD COLUMN "nodeMs" JSONB NOT NULL DEFAULT '{}',
 ADD COLUMN "inputTokens" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "outputTokens" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "embeddingTokens" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
 ADD COLUMN "invalidFindings" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "failedSpecialists" TEXT[] NOT NULL DEFAULT '{}';
CREATE TABLE index_snippet (
 "snapshotId" TEXT NOT NULL REFERENCES index_snapshot(id) ON DELETE CASCADE,
 "vectorId" TEXT NOT NULL, path TEXT NOT NULL, snippet TEXT NOT NULL,
 PRIMARY KEY ("snapshotId","vectorId")
);
CREATE INDEX index_snippet_fts ON index_snippet USING GIN (to_tsvector('simple',path || ' ' || snippet));

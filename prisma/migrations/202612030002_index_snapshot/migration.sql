CREATE TYPE "IndexStatus" AS ENUM ('BUILDING','READY','SUPERSEDED');
-- Preserve the namespace identity for asynchronous cleanup after its connection is deleted.
CREATE TABLE index_snapshot (
 id text PRIMARY KEY, "repositoryId" text NOT NULL, sha text NOT NULL,
 status "IndexStatus" NOT NULL DEFAULT 'BUILDING', "restartCount" integer NOT NULL DEFAULT 0,
 error text, "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "index_snapshot_repositoryId_status_idx" ON index_snapshot ("repositoryId",status);
CREATE UNIQUE INDEX index_one_ready ON index_snapshot ("repositoryId") WHERE status='READY';
CREATE UNIQUE INDEX index_one_build ON index_snapshot ("repositoryId") WHERE status='BUILDING';
CREATE TABLE index_file (
 "snapshotId" text NOT NULL REFERENCES index_snapshot(id) ON DELETE CASCADE ON UPDATE CASCADE,
 path text NOT NULL, "blobSha" text NOT NULL,count integer NOT NULL DEFAULT 0,
 done boolean NOT NULL DEFAULT false,pending jsonb, PRIMARY KEY ("snapshotId",path)
);

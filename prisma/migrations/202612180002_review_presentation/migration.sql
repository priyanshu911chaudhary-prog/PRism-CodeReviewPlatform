ALTER TABLE "review"
  ADD COLUMN "githubPostUrl" TEXT,
  ADD COLUMN "publishedAt" TIMESTAMP(3),
  ADD COLUMN "changedFileCount" INTEGER,
  ADD COLUMN "coverage" JSONB;

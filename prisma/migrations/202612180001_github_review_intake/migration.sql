ALTER TABLE "GithubDelivery"
  ADD COLUMN "githubId" BIGINT,
  ADD COLUMN "prNumber" INTEGER,
  ADD COLUMN "headSha" TEXT;

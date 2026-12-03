ALTER TABLE "review" ADD COLUMN "restartCount" INTEGER NOT NULL DEFAULT 0 CHECK ("restartCount" >= 0);

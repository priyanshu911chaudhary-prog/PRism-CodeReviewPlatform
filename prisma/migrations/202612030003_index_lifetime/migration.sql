ALTER TABLE repository ADD COLUMN "lastIndexIntent" text;
ALTER TABLE review ADD COLUMN "diffOnly" boolean NOT NULL DEFAULT false;
-- Only after explicit operator backfill or a new push will legacy connections be indexed.
UPDATE repository SET "indexedAt"=NULL WHERE "indexedAt" IS NOT NULL;
CREATE FUNCTION schedule_snapshot_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='SUPERSEDED' AND OLD.status <> NEW.status THEN
  INSERT INTO "QueueOutbox" (id,job,"targetId","availableAt") VALUES(gen_random_uuid()::text,'index-repo','cleanup:'||NEW.id,now())
  ON CONFLICT(job,"targetId") DO UPDATE SET "publishedAt"=NULL, "availableAt"=now(),error=NULL,attempts=0;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cleanup_retired_snapshot AFTER UPDATE OF status ON index_snapshot FOR EACH ROW EXECUTE FUNCTION schedule_snapshot_cleanup();
CREATE FUNCTION retire_disconnected_snapshots() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE index_snapshot SET status='SUPERSEDED',error=NULL,"restartCount"=0,"updatedAt"=now() WHERE "repositoryId"=OLD.id AND status <> 'SUPERSEDED';
 RETURN OLD;
END $$;
CREATE TRIGGER cleanup_repository_vectors BEFORE DELETE ON repository FOR EACH ROW EXECUTE FUNCTION retire_disconnected_snapshots();

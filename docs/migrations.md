# Data integrity rollout

## Before the maintenance window

Take a PostgreSQL backup and verify that it restores. Record the deployed application revision, worker image revision, registered GitHub callback URLs and the current signing secret in your secret manager. Test the upgrade on the restored database. Allow space and a maintenance window for the review table rewrite and index creation.

Inspect the distinct values in `review.status`, `user.subscriptionStatus` and `user.subscriptionTier`. The migration recognizes the new enum labels case-insensitively and maps completed reviews to POSTED. Unknown labels, negative counters and invalid live repository counts in the JSON abort the SQL transaction. Resolve unexpected values on the restored copy before production. Historical JSON keys for disconnected repositories stay in the original column.

## Deployment order

1. Pause incoming deliveries and repository/billing writes. Keep the relay and workers running until the unpublished outbox count, ready and unacknowledged message counts, and TTL retry queue depths reach zero. Record and investigate dead letters. Send SIGTERM and allow active handlers to drain before stopping the broker.
2. From the release checkout, run `npm ci` and `npx prisma migrate deploy`. The data-integrity SQL runs in one transaction. It converts user and review enums, creates unique indexes, gives historical reviews distinct `legacy-<id>` markers, copies each owner's live review counters, and recalculates connection counts. It retains historical review bodies, the original JSON, receipt tables and the physical Test table.
3. Configure the existing callback base URL, GitHub signing secret and database connection. Run `npm run migrate:data -- --dry-run`. This is the same command as `migrate:hooks`. It reads the canonical GitHub identity, checks the numeric ID, requires exactly one matching callback, and reports the repository changes and their count. Resolve missing credentials, identity mismatches or ambiguous callbacks individually. A dry run makes zero writes.
4. Run `npm run migrate:data -- --apply` during the write pause. It sets the callback signing secret and stores the canonical identity and hook ID. Partial failures exit nonzero. Re-run after correcting them. A fresh preview should report zero repository identity changes. GitHub does not expose the current secret for comparison.
5. Deploy the new application and start its RabbitMQ worker together. Resume deliveries, replay any paused deliveries, and check a review against its head SHA, stored comment ID and usage. Keep the JSON column through this release. Assess backups, lagging consumers and rollback requirements before removing it in a separate migration.

## Recovery

A SQL failure rolls the transaction back. Check PostgreSQL and Prisma migration status before retrying. If Prisma records the failed migration, use `prisma migrate resolve --rolled-back 202612020001_data_integrity` only after verifying the database rolled back.

After a successful upgrade, switching to the previous binary alone is unsafe. It writes free-form statuses and JSON counters and expects globally unique GitHub IDs. Prefer a forward correction. To restore the pre-upgrade backup, pause writers and workers, save post-upgrade changes separately, restore the database, then deploy the matching application and worker versions. Reconcile deliveries and billing activity received since the backup.

Rollback cannot reconstruct original enum casing, historical head SHAs or remote comment IDs for legacy reviews. A database restore cannot undo posted or edited GitHub comments, retract queued events, restore a deleted remote hook, or recover a previous webhook secret from GitHub. Reconfigure affected hooks with the intended secret. Disconnect permanently deletes the local review history for that connection.

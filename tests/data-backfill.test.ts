import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";
import { test, expect } from "vitest";
import { startDatabase } from "./helpers/postgres";

test("upgrades populated legacy rows and retains their original counters and history", async () => {
  const database = await startDatabase();
  const client = new Client({ connectionString: database.url });
  try {
    await client.connect();
    await client.query("CREATE SCHEMA legacy; SET search_path TO legacy");
    const migrations = readdirSync("prisma/migrations", { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    const target = "202612020001_data_integrity";
    const sql = (name: string) =>
      readFileSync("prisma/migrations/" + name + "/migration.sql", "utf8");
    for (const name of migrations.filter((name) => name < target))
      await client.query(sql(name));
    await client.query(`INSERT INTO "Test" VALUES ('retained','historical');
   INSERT INTO "user" (id,name,email,"updatedAt","subscriptionTier","subscriptionStatus") VALUES ('u','U','u@example.test',now(),'pro','active');
   INSERT INTO repository (id,"githubId",name,owner,"fullName",url,"userId","updatedAt") VALUES ('r',1,'repo','org','org/repo','url','u',now());
   INSERT INTO "userUsage" (id,"userId","repositoriesCount","reviewsCounts","updatedAt") VALUES ('usage','u',99,'{"r":4,"disconnected":2}',now());
   INSERT INTO review (id,"repositoryId","prNumber","prTitle","prUrl",review,status,"updatedAt") SELECT s,'r',1,'title','url','body',s,now() FROM unnest(ARRAY['Completed','completed','Failed']) s;`);
    await client.query(sql(target));
    expect(
      (
        await client.query(
          'SELECT "subscriptionTier","subscriptionStatus" FROM "user"',
        )
      ).rows,
    ).toEqual([{ subscriptionTier: "PRO", subscriptionStatus: "ACTIVE" }]);
    expect(
      (await client.query('SELECT count FROM "RepositoryReviewUsage"')).rows,
    ).toEqual([{ count: 4 }]);
    expect(
      (
        await client.query(
          'SELECT "repositoriesCount","reviewsCounts" FROM "userUsage"',
        )
      ).rows,
    ).toEqual([
      { repositoriesCount: 1, reviewsCounts: { r: 4, disconnected: 2 } },
    ]);
    const reviews = await client.query(
      'SELECT id,status,"headSha",review FROM review',
    );
    expect(reviews.rows).toHaveLength(3);
    for (const row of reviews.rows)
      expect(row).toMatchObject({
        status: row.id === "Failed" ? "FAILED" : "POSTED",
        headSha: "legacy-" + row.id,
        review: "body",
      });
    expect((await client.query('SELECT name FROM "Test"')).rows).toEqual([
      { name: "historical" },
    ]);
    await client.query(sql("202612020002_queue"));
    expect((await client.query('SELECT job FROM "QueueOutbox"')).rows).toEqual(
      [],
    );
  } finally {
    await client.end();
    await database.stop();
  }
}, 120000);

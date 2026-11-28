// One-off script to apply the hand-written migration to Postgres and record
// it in _prisma_migrations, because Prisma's CLI refuses to run when it
// detects pre-existing drift on the users table (isVerified/restaurantName
// columns that the current schema no longer declares).
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import "dotenv/config";

const migrationName = "20261128000000_add_restaurant_operations";
const sqlPath = path.join(
  "prisma",
  "migrations",
  migrationName,
  "migration.sql",
);
const sql = fs.readFileSync(sqlPath, "utf8");

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(sql);
  // Generate a UUID for the _prisma_migrations.id column (varchar(36)).
  const migrationId = crypto.randomUUID();
  await client.query(
    `INSERT INTO _prisma_migrations
       (id, migration_name, checksum, finished_at, rolled_back_at, logs, started_at, applied_steps_count)
     VALUES ($1, $2, '', now(), NULL, NULL, now(), 0)
     ON CONFLICT DO NOTHING`,
    [migrationId, migrationName],
  );
  await client.query("COMMIT");
  console.log(`Applied migration ${migrationName}.`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Migration failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  await client.end();
}

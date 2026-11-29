// Apply the table_qr_tokens migration to Postgres and record it in
// _prisma_migrations. Mirrors scripts/apply-migration.mjs.
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import "dotenv/config";

const migrationName = "20261129000000_table_qr_tokens";
const sqlPath = path.join("prisma", "migrations", migrationName, "migration.sql");
const sql = fs.readFileSync(sqlPath, "utf8");

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(sql);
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

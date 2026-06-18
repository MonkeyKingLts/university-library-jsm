// Apply the repo's Drizzle SQL migrations to local Postgres over TCP.
//
// `npm run db:migrate` (drizzle-kit) uses the @neondatabase/serverless driver,
// which only speaks Neon's WebSocket/HTTP protocol and cannot reach a plain
// local Postgres. Rather than adding a pg/postgres driver to the project (which
// would change the repo's dependency manifest), this runner reads the same
// migrations/*.sql files and executes them directly, tracking applied files so
// it is idempotent.
//
// Requires NODE_PATH to include the dev-tools node_modules (for pg).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pg = require("pg");
const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");

const PG_CONN =
  process.env.NEON_PROXY_PG_URL || "postgres://app:app@127.0.0.1:5432/main";

async function main() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`No migrations directory at ${MIGRATIONS_DIR}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const client = new Client({ connectionString: PG_CONN });
  await client.connect();

  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS drizzle_local_migrations (
         id serial PRIMARY KEY,
         name text NOT NULL UNIQUE,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );

    const applied = new Set(
      (await client.query("SELECT name FROM drizzle_local_migrations")).rows.map(
        (r) => r.name,
      ),
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`= already applied: ${file}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const statements = sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean);

      await client.query("BEGIN");
      try {
        for (const stmt of statements) {
          await client.query(stmt);
        }
        await client.query(
          "INSERT INTO drizzle_local_migrations (name) VALUES ($1)",
          [file],
        );
        await client.query("COMMIT");
        console.log(`+ applied: ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Failed applying ${file}: ${err.message}`);
      }
    }

    console.log("Local migrations up to date.");
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});

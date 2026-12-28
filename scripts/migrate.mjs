import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { serializeDatabaseError } from "./database-error.mjs";
import { log } from "./json-log.mjs";
import { migrationsDatabaseUrl } from "./validate-env.mjs";

// The migration job (README "Migration'lar"): applies migrations/NNNN_name.sql and exits. It opens no port
// and reads no setting but the database address: DATABASE_MIGRATIONS_URL (the role that owns the
// schema), else DATABASE_URL. Its last line on stdout is the report, one JSON object:
// {"event":"migrations","ok":true,"from":…,"to":…,"latest":…,"applied":[…],…} (file names; from and
// to the newest recorded before and after, null for none); on failure "ok":false and "error".
// Exit 0 applied (or nothing to apply), 1 a migration or the database failed, 2 configuration.

const migrationsDirectory = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

let connectionString;
try {
  connectionString = migrationsDatabaseUrl(process.env);
} catch (error) {
  log("error", "database_migration_failed", {
    event: "migrations",
    ok: false,
    error: error instanceof Error ? error.message : "Database environment validation failed.",
  });
  process.exit(2);
}

const pool = new pg.Pool({ connectionString, max: 2 });

/** The newest recorded migration, null when there is none (or no table yet). It changes nothing. */
async function newestRecorded() {
  const table = await pool.query("SELECT to_regclass('account_center_schema_migrations') IS NOT NULL AS present");
  if (!table.rows[0].present) return null;
  const { rows } = await pool.query("SELECT max(name) AS name FROM account_center_schema_migrations");
  return rows[0].name;
}

try {
  // Match the account-center rule in goc-denetimi.yml. Even a misplaced *.verify.sql must stay out.
  const names = (await readdir(migrationsDirectory)).sort();
  const files = names.filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name));
  const skipped = names.filter((name) => /\.sql$/i.test(name) && !files.includes(name));
  if (skipped.length > 0) {
    log("warn", "database_migration_files_skipped", { event: "database_migration_files_skipped", files: skipped });
  }
  // Read before the first file's lock: a process migrating in between makes `applied` miss what it
  // applied; `to` is always where the database is.
  const from = await newestRecorded();
  const applied = [];

  for (const name of files) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [781_904_214]);
      await client.query(
        "CREATE TABLE IF NOT EXISTS account_center_schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      const existing = await client.query(
        "SELECT 1 FROM account_center_schema_migrations WHERE name = $1",
        [name],
      );
      if (existing.rowCount === 0) {
        await client.query(await readFile(join(migrationsDirectory, name), "utf8"));
        await client.query("INSERT INTO account_center_schema_migrations (name) VALUES ($1)", [name]);
        applied.push(name);
        log("info", "database_migration_applied", { event: "database_migration_applied", migration: name });
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  const to = await newestRecorded();
  log("info", "database_migrations_applied", {
    event: "migrations",
    ok: true,
    from,
    to,
    latest: files.at(-1) ?? null,
    applied,
  });
} catch (error) {
  log("error", "database_migration_failed", { ...serializeDatabaseError(error), event: "migrations", ok: false });
  process.exitCode = 1;
} finally {
  await pool.end();
}

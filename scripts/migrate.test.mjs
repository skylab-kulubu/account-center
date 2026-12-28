import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

// The migration job (`node scripts/migrate.mjs`): its exit code and its last line, the report. The
// PostgreSQL cases need TEST_DATABASE_URL (CI's verify job) and run in a database of their own.

const script = fileURLToPath(new URL("./migrate.mjs", import.meta.url));
const files = readdirSync(new URL("../migrations", import.meta.url))
  .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  .sort();
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const unreachable = "postgres://nobody:secret-password@127.0.0.1:1/none?connect_timeout=1";

const database = { skip: testDatabaseUrl ? false : "TEST_DATABASE_URL is not set" };
let pg;
let admin;
let name;
let url;

before(async () => {
  if (!testDatabaseUrl) return;
  pg = (await import("pg")).default;
  admin = new pg.Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  name = `account_center_migrate_${randomBytes(4).toString("hex")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const parsed = new URL(testDatabaseUrl);
  parsed.pathname = `/${name}`;
  url = parsed.toString();
});

after(async () => {
  if (!admin) return;
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
});

/** Runs the job with only env (and PATH); resolves with its exit code, output and report. */
function migrate(env, { onSpawn, job = script } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [job], { env: { PATH: process.env.PATH, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      const lines = stdout.trim().split("\n");
      let report;
      try {
        report = JSON.parse(lines.at(-1));
      } catch {
        report = undefined;
      }
      resolve({ code, stdout, stderr, report });
    });
    onSpawn?.(child);
  });
}

test("refuses to run without a database address, exit 2 and a report", async () => {
  const run = await migrate({});
  assert.equal(run.code, 2, run.stdout + run.stderr);
  assert.equal(run.report?.event, "migrations");
  assert.equal(run.report.ok, false);
  assert.match(run.report.error, /DATABASE_URL/);
});

test("names DATABASE_MIGRATIONS_URL when that address is the bad one", async () => {
  const run = await migrate({ DATABASE_URL: unreachable, DATABASE_MIGRATIONS_URL: "mysql://x" });
  assert.equal(run.code, 2, run.stdout + run.stderr);
  assert.match(run.report.error, /^DATABASE_MIGRATIONS_URL /);
});

test("a database that does not answer is exit 1, without the password in the output", async () => {
  const run = await migrate({ DATABASE_URL: unreachable });
  assert.equal(run.code, 1, run.stdout + run.stderr);
  assert.equal(run.report?.event, "migrations");
  assert.equal(run.report.ok, false);
  assert.doesNotMatch(run.stdout + run.stderr, /secret-password/);
});

test("the server's start script runs no migration", () => {
  const start = readFileSync(new URL("./start.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(start, /migrate|account_center_schema_migrations/);
});

test("applies every migration with DATABASE_MIGRATIONS_URL, then finds nothing to do", database, async () => {
  const first = await migrate({ DATABASE_URL: unreachable, DATABASE_MIGRATIONS_URL: url });
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.doesNotMatch(first.stdout, /database_migration_files_skipped/);
  assert.deepEqual(
    { event: first.report.event, ok: first.report.ok, from: first.report.from, to: first.report.to, latest: first.report.latest, applied: first.report.applied },
    { event: "migrations", ok: true, from: null, to: files.at(-1), latest: files.at(-1), applied: files },
  );

  const again = await migrate({ DATABASE_URL: url });
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.deepEqual(
    { from: again.report.from, to: again.report.to, applied: again.report.applied },
    { from: files.at(-1), to: files.at(-1), applied: [] },
  );
});

test("a verify file is never run or recorded, and the migrations before it stay as they were", database, async () => {
  // Production records these names: the runner must keep finding them, in this order.
  assert.deepEqual(files.slice(0, 10), [
    "0001_bff_web_sessions.sql",
    "0002_auth_security_controls.sql",
    "0003_native_handoff.sql",
    "0004_account_action_results.sql",
    "0005_account_deletion_intents.sql",
    "0006_account_sudo.sql",
    "0007_account_deletion_confirmations.sql",
    "0008_drop_native_handoff.sql",
    "0009_account_notice_dismissals.sql",
    "0010_account_session_rotation_salt.sql",
  ]);
  const directory = mkdtempSync(join(tmpdir(), "account-center-migrate-"));
  const verifyDatabase = `${name}_verify`;
  let client;
  try {
    const here = fileURLToPath(new URL(".", import.meta.url));
    cpSync(join(here, "../migrations"), join(directory, "migrations"), { recursive: true });
    mkdirSync(join(directory, "scripts"));
    for (const file of ["migrate.mjs", "database-error.mjs", "json-log.mjs", "validate-env.mjs"]) {
      cpSync(join(here, file), join(directory, "scripts", file));
    }
    symlinkSync(join(here, "../node_modules"), join(directory, "node_modules"));
    // A misplaced verify file sorts after the last migration. It must not become the reported latest.
    mkdirSync(join(directory, "migrations/verify"), { recursive: true });
    writeFileSync(join(directory, "migrations/verify/9998.verify.sql"), "SELECT 1 / 0;");
    writeFileSync(join(directory, "migrations/9999.verify.sql"), "SELECT 1 / 0;");
    writeFileSync(join(directory, "migrations/9999_example.verify.sql"), "SELECT 1 / 0;");
    writeFileSync(join(directory, "migrations/notes.sql"), "SELECT 1 / 0;");
    writeFileSync(join(directory, "migrations/9998_example.sql"), "CREATE TABLE verify_example (id int);");

    await admin.query(`CREATE DATABASE ${verifyDatabase}`);
    const address = new URL(url);
    address.pathname = `/${verifyDatabase}`;
    const run = await migrate({ DATABASE_URL: address.toString() }, { job: join(directory, "scripts/migrate.mjs") });
    assert.equal(run.code, 0, run.stdout + run.stderr);
    const expected = [...files, "9998_example.sql"];
    assert.deepEqual(run.report.applied, expected);
    assert.equal(run.report.latest, "9998_example.sql");
    assert.equal(run.report.to, "9998_example.sql");
    const warnings = run.stdout.trim().split("\n").map((line) => JSON.parse(line)).filter(({ level }) => level === "warn");
    assert.deepEqual(
      warnings.map(({ event, files: skipped }) => ({ event, skipped })),
      [{ event: "database_migration_files_skipped", skipped: ["9999.verify.sql", "9999_example.verify.sql", "notes.sql"] }],
    );

    client = new pg.Client({ connectionString: address.toString() });
    await client.connect();
    const { rows } = await client.query('SELECT name FROM account_center_schema_migrations ORDER BY name COLLATE "C"');
    assert.deepEqual(rows.map((row) => row.name), expected);
  } finally {
    await client?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${verifyDatabase} WITH (FORCE)`);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("waits while another process holds the migrations' lock", database, async () => {
  const holder = new pg.Client({ connectionString: url });
  await holder.connect();
  try {
    await holder.query("SELECT pg_advisory_lock($1)", [781_904_214]);
    let exited = false;
    const run = migrate({ DATABASE_URL: url }, {
      onSpawn: (child) =>
        child.on("exit", () => {
          exited = true;
        }),
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(exited, false, "ran while the lock was held");
    await holder.query("SELECT pg_advisory_unlock($1)", [781_904_214]);
    const done = await run;
    assert.equal(done.code, 0, done.stdout + done.stderr);
    assert.equal(done.report.ok, true);
  } finally {
    await holder.end();
  }
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

// The migration job (`node scripts/migrate.mjs`): its exit code and its last line, the report. The
// PostgreSQL cases need TEST_DATABASE_URL (CI's verify job) and run in a database of their own.

const script = fileURLToPath(new URL("./migrate.mjs", import.meta.url));
const files = readdirSync(new URL("../migrations", import.meta.url)).filter((name) => name.endsWith(".sql")).sort();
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
function migrate(env, { onSpawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, ...env } });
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

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// migrations/verify/<NNNN>.verify.sql tells the release whether its migration ran. Needs
// TEST_DATABASE_URL (CI's verify job); every case runs in a database of its own.

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const database = { skip: testDatabaseUrl ? false : "TEST_DATABASE_URL is not set" };

// The verify files a later migration ends: number → the migration that drops what the file looks
// for. Such a file says 1 until that migration and 0 after it. A released file can neither change
// nor go, so the drop is written here, with its reason.
const removedLater = {};

const verifyTable = (name) => `SELECT CASE WHEN to_regclass('public.${name}') IS NOT NULL THEN 1 ELSE 0 END;`;

/**
 * Runs migrations (name → SQL) in order on an empty database and names what the verify files
 * (number → SQL) say wrong: 0 right before their migration, 1 right after it and 1 at the end, or
 * until the migration that removed names for them.
 */
async function wrongVerifyFiles(migrations, verify, removed) {
  const { default: pg } = await import("pg");
  const admin = new pg.Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  const name = `account_center_verify_${randomBytes(4).toString("hex")}`;
  const url = new URL(testDatabaseUrl);
  url.pathname = `/${name}`;
  const wrong = [];
  let client;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    const says = async (number, when, want) => {
      let got;
      try {
        const { rows } = await client.query({ text: verify[number], rowMode: "array" });
        if (rows.length !== 1 || rows[0].length !== 1) {
          wrong.push(`${number} ${when}: expected one row and one column`);
          return;
        }
        got = rows[0][0];
      } catch (error) {
        got = error.message;
      }
      if (got !== want) wrong.push(`${number} ${when}: ${got}, want ${want}`);
    };
    const files = Object.keys(migrations).sort();
    const numbers = files.map((file) => file.split("_", 1)[0]);
    for (const number of Object.keys(verify)) {
      if (!numbers.includes(number)) wrong.push(`${number}: no migration`);
    }
    for (const [number, by] of Object.entries(removed)) {
      if (!verify[number] || !numbers.includes(by) || by <= number) wrong.push(`${number}: ${by} cannot remove it`);
    }
    for (const [i, file] of files.entries()) {
      const number = numbers[i];
      const ends = Object.keys(removed).filter((old) => removed[old] === number && verify[old]);
      if (verify[number]) await says(number, "before", 0);
      for (const old of ends) await says(old, `before ${number}`, 1);
      await client.query(migrations[file]);
      if (verify[number]) await says(number, "after", 1);
      for (const old of ends) await says(old, `after ${number}`, 0);
    }
    for (const number of Object.keys(verify).sort()) {
      if (numbers.includes(number) && !removed[number]) await says(number, "at the end", 1);
    }
  } finally {
    await client?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
  return wrong;
}

test("every verify file tells whether its migration ran", database, async () => {
  const directory = new URL("../migrations/", import.meta.url);
  // An example after the real migrations keeps the check at work while none of them has a file.
  const migrations = { "9999_example.sql": "CREATE TABLE verify_example (id int);" };
  const verify = { 9999: verifyTable("verify_example") };
  for (const path of readdirSync(directory, { recursive: true, encoding: "utf8" })) {
    const file = /^verify\/(\d{4})\.verify\.sql$/.exec(path);
    if (file) verify[file[1]] = readFileSync(new URL(path, directory), "utf8");
    else if (/^\d{4}_[a-z0-9_]+\.sql$/.test(path)) migrations[path] = readFileSync(new URL(path, directory), "utf8");
    else assert.equal(path, "verify", "neither a migration nor a verify file");
  }
  assert.deepEqual(await wrongVerifyFiles(migrations, verify, removedLater), []);
});

test("finds the verify files that are wrong", database, async () => {
  const table = (name) => `CREATE TABLE ${name} (id int);`;
  const wrong = await wrongVerifyFiles(
    {
      "0001_good.sql": table("good"),
      "0002_always.sql": table("always"),
      "0003_never.sql": table("never"),
      "0004_undone.sql": table("undone"),
      "0005_undo.sql": "DROP TABLE undone;",
      "0007_old.sql": table("old"),
      "0008_drop.sql": "DROP TABLE old;",
      "0009_kept.sql": table("kept"),
      "0010_drops_nothing.sql": "SELECT 1;",
      "0011_listed.sql": table("listed"),
      "0013_multiple.sql": table("multiple"),
    },
    {
      "0001": verifyTable("good"),
      "0002": "SELECT CASE WHEN true THEN 1 ELSE 0 END;",
      "0003": verifyTable("nevr"),
      "0004": verifyTable("undone"),
      "0006": verifyTable("good"),
      "0007": verifyTable("old"),
      "0009": verifyTable("kept"),
      "0011": verifyTable("listed"),
      "0013": "SELECT CASE WHEN to_regclass('public.multiple') IS NOT NULL THEN 1 ELSE 0 END FROM generate_series(1,2);",
    },
    { "0007": "0008", "0009": "0010", "0011": "0012" },
  );
  assert.deepEqual(wrong, [
    "0006: no migration",
    "0011: 0012 cannot remove it",
    "0002 before: 1, want 0",
    "0003 after: 0, want 1",
    "0009 after 0010: 1, want 0",
    "0013 before: expected one row and one column",
    "0013 after: expected one row and one column",
    "0003 at the end: 0, want 1",
    "0004 at the end: 0, want 1",
    "0013 at the end: expected one row and one column",
  ]);
});

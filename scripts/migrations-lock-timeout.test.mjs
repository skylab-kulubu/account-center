import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The newest migration merged before this check: every later migration sets
// lock_timeout (SET LOCAL lock_timeout = '5s'; scripts/migrate.mjs runs each
// file in its own transaction) before it takes a lock, so an ALTER TABLE
// queued behind a long transaction fails fast instead of holding every read
// and write of the table behind it while it waits. The files up to this one
// were applied as they are and stay so.
const lockTimeoutSince = 10;

const setsLockTimeout = /\bSET\s+(LOCAL\s+)?lock_timeout\b/i;

// withoutLockTimeout names the migrations in files (name → SQL) numbered after
// since whose SQL, comments left out, does not set lock_timeout. A name
// without a NNNN_ number is named too.
function withoutLockTimeout(files, since) {
  return Object.keys(files)
    .sort()
    .filter((name) => {
      const match = /^(\d{4})_/.exec(name);
      if (!match) return true;
      if (Number(match[1]) <= since) return false;
      const sql = files[name]
        .split("\n")
        .map((line) => {
          const comment = line.indexOf("--");
          return comment >= 0 ? line.slice(0, comment) : line;
        })
        .join("\n");
      return !setsLockTimeout.test(sql);
    });
}

test("new migrations set lock_timeout", async () => {
  const directory = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  const files = {};
  const names = (await readdir(directory)).filter((name) => name.endsWith(".sql") && !name.endsWith(".verify.sql"));
  for (const name of names) {
    assert.match(name, /^\d{4}_[a-z0-9_]+\.sql$/, "unexpected migration name");
    files[name] = await readFile(join(directory, name), "utf8");
  }

  assert.deepEqual(
    withoutLockTimeout(files, lockTimeoutSince),
    [],
    "start each new migration with SET LOCAL lock_timeout = '5s';",
  );
});

test("names the newer migrations that do not set lock_timeout", () => {
  const files = {
    "0010_old.sql": "ALTER TABLE account_sessions ADD COLUMN a int;",
    "0011_set.sql": "SET LOCAL lock_timeout = '5s';\nALTER TABLE account_sessions ADD COLUMN b int;",
    "0012_session.sql": "set lock_timeout to '5s';\nALTER TABLE account_sessions ADD COLUMN c int;",
    "0013_missing.sql": "ALTER TABLE account_sessions ADD COLUMN d int;",
    "0014_commented.sql": "-- SET LOCAL lock_timeout = '5s';\nALTER TABLE account_sessions ADD COLUMN e int;",
    "notes.sql": "SET LOCAL lock_timeout = '5s';",
  };

  assert.deepEqual(withoutLockTimeout(files, 10), ["0013_missing.sql", "0014_commented.sql", "notes.sql"]);
});

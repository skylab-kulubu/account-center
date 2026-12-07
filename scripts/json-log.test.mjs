import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLogLine } from "./json-log.mjs";

test("writes the shared log fields first, then the job's fields", () => {
  const line = formatLogLine(
    "info",
    "database_migration_applied",
    { event: "database_migration_applied", migration: "0001.sql" },
    { now: new Date("2026-12-07T10:11:12.345Z"), service: "account-center" },
  );

  assert.equal(
    line,
    '{"time":"2026-12-07T10:11:12.345Z","level":"info","msg":"database_migration_applied","service":"account-center","event":"database_migration_applied","migration":"0001.sql"}',
  );
});

test("takes the service name from OTEL_SERVICE_NAME and never lets a field replace a shared one", () => {
  const parsed = JSON.parse(formatLogLine("error", "auth_prune_failed", { level: "info", msg: "x", time: "y", skipped: undefined }, { service: " account-center-test " }));

  assert.equal(parsed.level, "error");
  assert.equal(parsed.msg, "auth_prune_failed");
  assert.equal(parsed.service, "account-center-test");
  assert.match(parsed.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal("skipped" in parsed, false);
});

test("falls back to account-center without OTEL_SERVICE_NAME", () => {
  assert.equal(JSON.parse(formatLogLine("info", "m", {}, { service: undefined })).service, "account-center");
});

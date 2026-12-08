/**
 * The JSON log line of the one-off jobs (migration, auth prune, the start
 * check), in the shape the app writes (`src/server/observability/log.ts`,
 * gözlemlenebilirlik sözleşmesi §2.1): `time` (RFC 3339, UTC, milliseconds),
 * `level`, `msg`, `service` (= `OTEL_SERVICE_NAME`), then the fields. A job
 * has no request, so no request or trace IDs. Fields are event names and
 * counts only: never a secret, address or connection string.
 */
const RESERVED = new Set(["time", "level", "msg", "service", "request_id", "trace_id", "span_id"]);

export function formatLogLine(level, msg, fields = {}, { now = new Date(), service = process.env.OTEL_SERVICE_NAME } = {}) {
  const line = {
    time: now.toISOString(),
    level,
    msg,
    service: service?.trim() || "account-center",
  };
  for (const [key, value] of Object.entries(fields)) {
    if (!RESERVED.has(key) && value !== undefined) line[key] = value;
  }
  return JSON.stringify(line);
}

/** One line to stdout, whatever the level (12-factor: the collector reads the container's output). */
export function log(level, msg, fields) {
  process.stdout.write(`${formatLogLine(level, msg, fields)}\n`);
}

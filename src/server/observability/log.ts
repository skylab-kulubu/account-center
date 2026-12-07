import { context as otelContext, trace, type Context } from "@opentelemetry/api";
import { acceptedRequestId } from "@/lib/request-id";
import { requestIdFromContext } from "@/server/observability/request-context";

export type LogLevel = "debug" | "info" | "warn" | "error";

/**
 * Fields a caller adds to a line. The sözleşme's own names (§2.1) are set by
 * the logger and cannot be overwritten; `request_id` may be passed when the
 * caller already holds the request's ID.
 */
export type LogFields = Record<string, unknown> & { request_id?: string };

const RESERVED = new Set(["time", "level", "msg", "service", "request_id", "trace_id", "span_id"]);
export const DEFAULT_SERVICE_NAME = "account-center";

type LineOptions = { now?: Date; context?: Context; service?: string | undefined };

/**
 * One JSON object, the shape every SKY LAB service writes (gözlemlenebilirlik
 * sözleşmesi §2.1): `time` (RFC 3339, UTC, milliseconds), `level`, `msg`,
 * `service` (= `OTEL_SERVICE_NAME`), then `request_id`, `trace_id` and
 * `span_id` when the line belongs to a request or a trace, then the caller's
 * fields. Callers pass event names and allowlisted values only: never a
 * secret, token, raw IP, e-mail address or query string.
 */
export function formatLogLine(level: LogLevel, msg: string, fields: LogFields = {}, options: LineOptions = {}): string {
  const active = options.context ?? otelContext.active();
  const requestId = acceptedRequestId(fields.request_id) ?? requestIdFromContext(active);
  const spanContext = trace.getSpanContext(active);
  const traced = spanContext && trace.isSpanContextValid(spanContext) ? spanContext : undefined;

  const line: Record<string, unknown> = {
    time: (options.now ?? new Date()).toISOString(),
    level,
    msg,
    service: options.service?.trim() || process.env.OTEL_SERVICE_NAME?.trim() || DEFAULT_SERVICE_NAME,
  };
  if (requestId) line.request_id = requestId;
  if (traced) {
    line.trace_id = traced.traceId;
    line.span_id = traced.spanId;
  }
  for (const [key, value] of Object.entries(fields)) {
    if (!RESERVED.has(key) && value !== undefined) line[key] = value;
  }
  return JSON.stringify(line);
}

/**
 * Writes one line to stdout (12-factor: the collector reads the container's
 * output). The request and trace IDs come from the active context unless a
 * `context` is given.
 */
export function log(level: LogLevel, msg: string, fields?: LogFields, context?: Context): void {
  process.stdout.write(`${formatLogLine(level, msg, fields, context ? { context } : {})}\n`);
}

export const logger = {
  debug: (msg: string, fields?: LogFields) => log("debug", msg, fields),
  info: (msg: string, fields?: LogFields) => log("info", msg, fields),
  warn: (msg: string, fields?: LogFields) => log("warn", msg, fields),
  error: (msg: string, fields?: LogFields) => log("error", msg, fields),
};

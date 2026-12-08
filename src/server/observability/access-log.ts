import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ROOT_CONTEXT, SpanKind, trace, type SpanContext } from "@opentelemetry/api";
import type { ReadableSpan, Span, SpanProcessor } from "@opentelemetry/sdk-trace";
import { acceptedRequestId, REQUEST_ID_HEADER } from "@/lib/request-id";
import { log } from "@/server/observability/log";

/** Node.js publishes it for every request an `http`/`https` server receives, before the `request` event. */
const REQUEST_START = "http.server.request.start";
/** The probes the platform polls; they write no access line (sözleşme §2.1). */
const UNLOGGED_PATHS = new Set(["/api/health", "/api/ready"]);
/** The route of a request no Next.js route template matched (the proxy answered, a static file, a 404). */
export const UNMATCHED_ROUTE = "unmatched";

type Exchange = {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly startedAt: bigint;
  readonly logged: boolean;
  /** Server spans of this request that have started and not yet ended. */
  openSpans: number;
  /** The first server span's context: the trace (and span) the line belongs to. */
  spanContext?: SpanContext;
  route?: string;
  closedAt?: bigint;
  written: boolean;
};

function pathOf(url: string | undefined) {
  try {
    return new URL(url ?? "/", "http://request.invalid").pathname;
  } catch {
    return "/";
  }
}

function requestIdOf(exchange: Exchange) {
  const answered = exchange.response.getHeader(REQUEST_ID_HEADER);
  const received = exchange.request.headers[REQUEST_ID_HEADER];
  return acceptedRequestId(typeof answered === "string" ? answered : undefined)
    ?? acceptedRequestId(typeof received === "string" ? received : undefined);
}

function write(exchange: Exchange) {
  const status = exchange.response.statusCode;
  const elapsed = Number((exchange.closedAt ?? exchange.startedAt) - exchange.startedAt);
  const context = exchange.spanContext ? trace.setSpanContext(ROOT_CONTEXT, exchange.spanContext) : ROOT_CONTEXT;
  log(status >= 500 ? "error" : "info", "http request", {
    request_id: requestIdOf(exchange),
    method: exchange.request.method,
    route: exchange.route ?? UNMATCHED_ROUTE,
    status,
    // Microsecond precision, in milliseconds (as skykit-go's obs writes it).
    duration_ms: Math.round(elapsed / 1_000) / 1_000,
    // The connection closed before the response was complete.
    aborted: exchange.response.writableFinished ? undefined : true,
  }, context);
}

export type AccessLog = {
  /** Gives each request's line the route template and the trace: add it to the tracer provider. */
  readonly processor: SpanProcessor;
  stop(): void;
};

/**
 * The access line (sözleşme §2.1): one `info` line at the end of every HTTP
 * request (`error` for a 5xx) with `method`, `route`, `status`,
 * `duration_ms`, `request_id` and `trace_id`; never the path, the query or
 * the client's address. The health and readiness checks write none.
 *
 * Next.js has no hook at the end of a request, and for a request the proxy
 * lets through it records two server spans one after the other (the proxy
 * pass, then the render pass with the route template and the real status;
 * the first ends before the second starts). So the request itself is
 * followed: Node.js's `http.server.request.start` channel binds it to the
 * async context its handling runs in, the span processor counts the server
 * spans started in that context and takes the route template and trace from
 * them, and the line is written when the response has closed and every
 * server span has ended, whichever comes last. The status and duration are
 * the response's own; the request ID is the one the response carries (the
 * proxy's), else the caller's well-formed one.
 *
 * It works whether or not traces are exported. A span the sampler drops is
 * never seen here: such a request's line has no trace and the route
 * `unmatched`.
 */
export function startAccessLog(): AccessLog {
  const exchanges = new AsyncLocalStorage<Exchange>();
  const spans = new WeakMap<object, Exchange>();

  const finish = (exchange: Exchange) => {
    if (exchange.written || exchange.closedAt === undefined || exchange.openSpans > 0) return;
    exchange.written = true;
    if (exchange.logged) write(exchange);
  };

  const onRequestStart = (message: unknown) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const exchange: Exchange = {
      request,
      response,
      startedAt: process.hrtime.bigint(),
      logged: !UNLOGGED_PATHS.has(pathOf(request.url).replace(/(.)\/+$/, "$1")),
      openSpans: 0,
      written: false,
    };
    // The `request` event, and everything the handler starts from it, runs in this context.
    exchanges.enterWith(exchange);
    response.once("close", () => {
      exchange.closedAt = process.hrtime.bigint();
      finish(exchange);
    });
  };
  subscribe(REQUEST_START, onRequestStart);

  const processor: SpanProcessor = {
    onStart(span: Span) {
      if (span.kind !== SpanKind.SERVER) return;
      const exchange = exchanges.getStore();
      if (!exchange || exchange.written) return;
      exchange.openSpans += 1;
      exchange.spanContext ??= span.spanContext();
      spans.set(span, exchange);
    },
    onEnd(span: ReadableSpan) {
      const exchange = spans.get(span);
      if (!exchange) return;
      spans.delete(span);
      exchange.openSpans -= 1;
      const route = span.attributes["http.route"];
      if (typeof route === "string" && route) exchange.route = route;
      finish(exchange);
    },
    forceFlush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
  };

  return {
    processor,
    stop() {
      unsubscribe(REQUEST_START, onRequestStart);
    },
  };
}

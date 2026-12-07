import type { Attributes } from "@opentelemetry/api";
import type { ExportResult } from "@opentelemetry/core";
import type { ReadableSpan, SpanExporter, TimedEvent } from "@opentelemetry/sdk-trace";

/** Attributes that hold a URL; Next.js's request span puts the raw `req.url` (with its query) in `http.target`. */
const URL_ATTRIBUTES = new Set(["http.target", "http.url", "url.full", "url.original"]);
/** Never exported: the query on its own. */
const DROPPED_ATTRIBUTES = new Set(["url.query"]);
/** An exception event keeps its type; the message and the stack may quote input. */
const EXCEPTION_ATTRIBUTES = new Set(["exception.type"]);

function withoutQuery(value: string) {
  const end = value.search(/[?#]/);
  return end === -1 ? value : value.slice(0, end);
}

function exportedAttributes(attributes: Attributes): Attributes {
  const result: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (DROPPED_ATTRIBUTES.has(key)) continue;
    result[key] = URL_ATTRIBUTES.has(key) && typeof value === "string" ? withoutQuery(value) : value;
  }
  return result;
}

function exportedEvent(event: TimedEvent): TimedEvent {
  if (event.name !== "exception") {
    return event.attributes ? { ...event, attributes: exportedAttributes(event.attributes) } : event;
  }
  const attributes = Object.fromEntries(
    Object.entries(event.attributes ?? {}).filter(([key]) => EXCEPTION_ATTRIBUTES.has(key)),
  );
  return { ...event, attributes };
}

/**
 * The span as it leaves the process: URLs without their query, no
 * `url.query`, exception events with their type only and the status without
 * its message. Traces follow the logs' rule (sözleşme §2.1): a query may
 * carry an OAuth code or an address, an error message may quote input.
 * A `ReadableSpan` cannot be changed once it has ended, so the exporter
 * hands the wrapped one a redacted copy.
 */
export function redactedSpan(span: ReadableSpan): ReadableSpan {
  return {
    name: withoutQuery(span.name),
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    status: { code: span.status.code },
    attributes: exportedAttributes(span.attributes),
    links: span.links,
    events: span.events.map(exportedEvent),
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}

/** Wraps the OTLP exporter so that every span passes `redactedSpan` on its way out. */
export class RedactingSpanExporter implements SpanExporter {
  constructor(private readonly exporter: SpanExporter) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    this.exporter.export(spans.map(redactedSpan), resultCallback);
  }

  shutdown(): Promise<void> {
    return this.exporter.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.exporter.forceFlush?.() ?? Promise.resolve();
  }
}

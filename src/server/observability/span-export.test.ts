// @vitest-environment node

import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { ExportResultCode, type ExportResult } from "@opentelemetry/core";
import { SimpleSpanProcessor, TracerProvider, type ReadableSpan, type SpanExporter } from "@opentelemetry/sdk-trace";
import { describe, expect, it } from "vitest";
import { RedactingSpanExporter } from "@/server/observability/span-export";

class CapturingExporter implements SpanExporter {
  spans: ReadableSpan[] = [];
  export(spans: ReadableSpan[], done: (result: ExportResult) => void) {
    this.spans.push(...spans);
    done({ code: ExportResultCode.SUCCESS });
  }
  async shutdown() {}
}

function exportOne(record: (provider: TracerProvider) => void) {
  const inner = new CapturingExporter();
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: new RedactingSpanExporter(inner) })] });
  record(provider);
  expect(inner.spans).toHaveLength(1);
  return inner.spans[0]!;
}

describe("span export", () => {
  it("sends URLs without their query and never the query attribute", () => {
    const exported = exportOne((provider) => {
      provider.getTracer("next.js").startSpan("GET /api/auth/callback?code=c0de", {
        kind: SpanKind.SERVER,
        attributes: {
          "http.method": "GET",
          "http.target": "/api/auth/callback?code=c0de&state=st4te",
          "http.url": "https://my.example/api/auth/callback?code=c0de#frag",
          "url.full": "https://core.example/v1/users/me?email=a%40b.c",
          "url.query": "?email=a%40b.c",
          "http.route": "/api/auth/callback",
        },
      }).end();
    });

    expect(exported.name).toBe("GET /api/auth/callback");
    expect(exported.attributes).toEqual({
      "http.method": "GET",
      "http.target": "/api/auth/callback",
      "http.url": "https://my.example/api/auth/callback",
      "url.full": "https://core.example/v1/users/me",
      "http.route": "/api/auth/callback",
    });
    expect(JSON.stringify(exported.attributes)).not.toMatch(/c0de|st4te|email/);
  });

  it("keeps an error's type but never its message or stack", () => {
    const exported = exportOne((provider) => {
      const span = provider.getTracer("next.js").startSpan("render");
      span.recordException(new TypeError("no row for ada@example.com"));
      span.addEvent("exception", { "exception.message": "token abc", "exception.stacktrace": "at x", "exception.type": "Error" });
      span.setStatus({ code: SpanStatusCode.ERROR, message: "no row for ada@example.com" });
      span.end();
    });

    expect(exported.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(exported.events.map(({ name, attributes }) => ({ name, attributes }))).toEqual([
      { name: "exception", attributes: { "exception.type": "TypeError" } },
      { name: "exception", attributes: { "exception.type": "Error" } },
    ]);
    expect(JSON.stringify({ events: exported.events, status: exported.status })).not.toMatch(/ada@|token|at x/);
  });

  it("keeps the span's identity, timing and resource", () => {
    let traceId = "";
    const exported = exportOne((provider) => {
      const span = provider.getTracer("t").startSpan("work");
      traceId = span.spanContext().traceId;
      span.end();
    });

    expect(exported.spanContext().traceId).toBe(traceId);
    expect(exported.kind).toBe(SpanKind.INTERNAL);
    expect(exported.duration).toEqual(expect.any(Array));
    expect(exported.resource).toBeDefined();
    expect(exported.instrumentationScope.name).toBe("t");
  });
});

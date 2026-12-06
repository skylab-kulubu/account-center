// @vitest-environment node

import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { context, ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contextWithRequestId } from "@/server/observability/request-context";
import { startTelemetry, tracesExportConfigured, type Telemetry } from "@/server/observability/telemetry";

const exporterModule = vi.hoisted(() => ({ imported: vi.fn(), constructed: vi.fn() }));
vi.mock("@opentelemetry/exporter-trace-otlp-http", () => {
  exporterModule.imported();
  return {
    OTLPTraceExporter: class {
      constructor() {
        exporterModule.constructed();
      }
      export() {}
      async shutdown() {}
      async forceFlush() {}
    },
  };
});

let telemetry: Telemetry | undefined;
let server: Server | undefined;
const nextFetchDisabled = process.env.NEXT_OTEL_FETCH_DISABLED;

afterEach(async () => {
  await telemetry?.shutdown();
  telemetry = undefined;
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
  if (nextFetchDisabled === undefined) delete process.env.NEXT_OTEL_FETCH_DISABLED;
  else process.env.NEXT_OTEL_FETCH_DISABLED = nextFetchDisabled;
  vi.restoreAllMocks();
  exporterModule.imported.mockClear();
  exporterModule.constructed.mockClear();
});

describe("trace export switch", () => {
  it.each([
    [{}, false],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "" }, false],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "   " }, false],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector:4318" }, true],
    [{ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://otel-collector:4318/v1/traces" }, true],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector:4318", OTEL_TRACES_EXPORTER: "none" }, false],
  ])("%o exports traces: %s", (env, expected) => {
    expect(tracesExportConfigured(env)).toBe(expected);
  });

  it("refuses an exporter it does not ship", () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(tracesExportConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://c:4318", OTEL_TRACES_EXPORTER: "zipkin" })).toBe(false);
  });
});

describe("telemetry start", () => {
  it("creates no exporter, and never loads its module, without an endpoint", async () => {
    const loader = vi.fn();
    telemetry = await startTelemetry({ OTEL_SERVICE_NAME: "account-center" }, loader);

    trace.getTracer("test").startSpan("work").end();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(telemetry?.exportsTraces).toBe(false);
    expect(loader).not.toHaveBeenCalled();
    expect(exporterModule.imported).not.toHaveBeenCalled();
    expect(exporterModule.constructed).not.toHaveBeenCalled();
  });

  it("loads the OTLP exporter once an endpoint is configured", async () => {
    telemetry = await startTelemetry({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector:4318" });

    expect(telemetry?.exportsTraces).toBe(true);
    expect(exporterModule.constructed).toHaveBeenCalledTimes(1);
  });

  it("does nothing when OTEL_SDK_DISABLED is true", async () => {
    const loader = vi.fn();
    telemetry = await startTelemetry({ OTEL_SDK_DISABLED: "true", OTEL_EXPORTER_OTLP_ENDPOINT: "http://c:4318" }, loader);

    expect(telemetry).toBeUndefined();
    expect(loader).not.toHaveBeenCalled();
  });

  it("hides Next.js's own fetch span unless it was set explicitly", async () => {
    delete process.env.NEXT_OTEL_FETCH_DISABLED;
    telemetry = await startTelemetry({});
    expect(process.env.NEXT_OTEL_FETCH_DISABLED).toBe("1");
    await telemetry?.shutdown();

    process.env.NEXT_OTEL_FETCH_DISABLED = "0";
    telemetry = await startTelemetry({});
    expect(process.env.NEXT_OTEL_FETCH_DISABLED).toBe("0");
  });

  it("sends traceparent and X-Request-Id, and no baggage, with a server-side fetch", async () => {
    const received: IncomingHttpHeaders[] = [];
    server = createServer((request, response) => {
      received.push(request.headers);
      response.end("ok");
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    telemetry = await startTelemetry({});
    const tracer = trace.getTracer("test");
    const handled = tracer.startSpan("GET /api/account/security");
    const requestContext = contextWithRequestId(trace.setSpan(ROOT_CONTEXT, handled), "req-42");

    await context.with(requestContext, async () => {
      const response = await fetch(`http://127.0.0.1:${port}/v1/users/me?code=secret`);
      await response.text();
    });
    handled.end();

    expect(received).toHaveLength(1);
    const headers = received[0]!;
    expect(headers["x-request-id"]).toBe("req-42");
    const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(String(headers.traceparent));
    expect(match?.[1]).toBe(handled.spanContext().traceId);
    // The fetch's own client span is the parent the downstream service sees.
    expect(match?.[2]).not.toBe(handled.spanContext().spanId);
    expect(headers.baggage).toBeUndefined();
  });

  it("sends neither header outside a request", async () => {
    const received: IncomingHttpHeaders[] = [];
    server = createServer((request, response) => {
      received.push(request.headers);
      response.end("ok");
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    telemetry = await startTelemetry({ OTEL_TRACES_SAMPLER: "always_off" });
    await (await fetch(`http://127.0.0.1:${port}/`)).text();

    expect(received[0]?.["x-request-id"]).toBeUndefined();
    expect(String(received[0]?.traceparent ?? "")).not.toMatch(/-01$/);
  });
});

// @vitest-environment node

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ROOT_CONTEXT, SpanKind, trace } from "@opentelemetry/api";
import { TracerProvider } from "@opentelemetry/sdk-trace";
import { afterEach, describe, expect, it } from "vitest";
import { startAccessLog, type AccessLog } from "@/server/observability/access-log";
import { spyOnLog } from "@/test/log-capture";

let accessLog: AccessLog | undefined;
let server: Server | undefined;

afterEach(async () => {
  accessLog?.stop();
  accessLog = undefined;
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

type Handler = (request: IncomingMessage, response: ServerResponse, tracer: ReturnType<TracerProvider["getTracer"]>) => Promise<void> | void;

/** A server whose handler records spans the way Next.js does, with the access log's span processor. */
async function serve(handler: Handler) {
  accessLog = startAccessLog();
  const provider = new TracerProvider({ spanProcessors: [accessLog.processor] });
  const tracer = provider.getTracer("next.js");
  server = createServer((request, response) => void handler(request, response, tracer));
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** The proxy's pass and then the render pass: two server spans, the second a child of the first, as Next.js records them. */
async function proxyThenRender(response: ServerResponse, tracer: ReturnType<TracerProvider["getTracer"]>, route: string, status: number) {
  const proxyPass = tracer.startSpan("GET", { kind: SpanKind.SERVER, attributes: { "http.target": "/x?code=secret" } });
  const traceId = proxyPass.spanContext().traceId;
  proxyPass.end();
  await tick();
  // Next.js extracts the proxy pass's context from the request headers for the render pass.
  const render = tracer.startSpan("GET", { kind: SpanKind.SERVER }, trace.setSpanContext(ROOT_CONTEXT, proxyPass.spanContext()));
  response.statusCode = status;
  response.setHeader("x-request-id", "req-access-1");
  response.end("ok");
  await tick();
  render.setAttribute("http.route", route);
  render.setAttribute("http.status_code", status);
  render.end();
  return traceId;
}

function lines(spy: ReturnType<typeof spyOnLog>) {
  return spy.mock.calls.map(([line]) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.msg === "http request");
}

describe("access log", () => {
  it("writes one line per request, with the route template, once the response and every server span are done", async () => {
    const info = spyOnLog("info");
    let traceId = "";
    const origin = await serve(async (_request, response, tracer) => {
      traceId = await proxyThenRender(response, tracer, "/api/auth/callback", 302);
    });

    await (await fetch(`${origin}/api/auth/callback?code=secret&state=other`, { redirect: "manual" })).text();
    await tick();
    await tick();

    const written = lines(info);
    info.mockRestore();
    expect(written).toHaveLength(1);
    expect(written[0]).toEqual({
      time: expect.any(String),
      level: "info",
      msg: "http request",
      service: "account-center",
      request_id: "req-access-1",
      trace_id: traceId,
      span_id: expect.stringMatching(/^[0-9a-f]{16}$/),
      method: "GET",
      route: "/api/auth/callback",
      status: 302,
      duration_ms: expect.any(Number),
    });
    expect(written[0]!.duration_ms as number).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(written[0])).not.toMatch(/secret|other|127\.0\.0\.1/);
  });

  it("writes a 5xx at error", async () => {
    const error = spyOnLog("error");
    const origin = await serve(async (_request, response, tracer) => {
      await proxyThenRender(response, tracer, "/api/account/security", 503);
    });

    await (await fetch(`${origin}/api/account/security`)).text();
    await tick();
    await tick();

    const written = lines(error);
    error.mockRestore();
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ level: "error", route: "/api/account/security", status: 503 });
  });

  it("writes a request the proxy answered itself, with no route, as unmatched", async () => {
    const info = spyOnLog("info");
    const origin = await serve((request, response, tracer) => {
      const span = tracer.startSpan("GET", { kind: SpanKind.SERVER });
      span.end();
      response.statusCode = 307;
      response.setHeader("x-request-id", "req-redirect");
      response.end();
    });

    await (await fetch(`${origin}/identity?x=1`, { redirect: "manual" })).text();
    await tick();

    const written = lines(info);
    info.mockRestore();
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ route: "unmatched", status: 307, request_id: "req-redirect" });
  });

  it("writes nothing for the health and readiness checks", async () => {
    const info = spyOnLog("info");
    const origin = await serve(async (_request, response, tracer) => {
      await proxyThenRender(response, tracer, "/api/health", 200);
    });

    await (await fetch(`${origin}/api/health`)).text();
    await (await fetch(`${origin}/api/ready?gate=skip`)).text();
    await tick();
    await tick();

    const written = lines(info);
    info.mockRestore();
    expect(written).toHaveLength(0);
  });

  it("keeps concurrent requests apart", async () => {
    const info = spyOnLog("info");
    const origin = await serve(async (request, response, tracer) => {
      const route = request.url!.startsWith("/a") ? "/a" : "/b";
      if (route === "/a") await new Promise((resolve) => setTimeout(resolve, 20));
      await proxyThenRender(response, tracer, route, 200);
    });

    await Promise.all([fetch(`${origin}/a`).then((r) => r.text()), fetch(`${origin}/b`).then((r) => r.text())]);
    await tick();
    await tick();

    const written = lines(info);
    info.mockRestore();
    expect(written.map(({ route }) => route).sort()).toEqual(["/a", "/b"]);
    expect(new Set(written.map(({ trace_id: traceId }) => traceId)).size).toBe(2);
  });
});

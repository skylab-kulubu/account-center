// @vitest-environment node

import { ROOT_CONTEXT, trace, TraceFlags } from "@opentelemetry/api";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatLogLine, log, logger } from "@/server/observability/log";
import { contextWithRequestId } from "@/server/observability/request-context";

const now = new Date("2026-12-07T10:11:12.345Z");
const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
const spanId = "00f067aa0ba902b7";
const traced = trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags: TraceFlags.SAMPLED, isRemote: true });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("JSON log line", () => {
  it("writes the shared fields in the sözleşme's order, then the caller's", () => {
    const line = formatLogLine("info", "email_action", { event: "email_action", outcome: "success" }, {
      now,
      context: contextWithRequestId(traced, "req-1"),
      service: "account-center",
    });

    expect(line).toBe(
      '{"time":"2026-12-07T10:11:12.345Z","level":"info","msg":"email_action","service":"account-center",' +
        `"request_id":"req-1","trace_id":"${traceId}","span_id":"${spanId}",` +
        '"event":"email_action","outcome":"success"}',
    );
  });

  it("leaves out the request and trace IDs outside a request", () => {
    const parsed = JSON.parse(formatLogLine("warn", "m", {}, { now, context: ROOT_CONTEXT }));

    expect(Object.keys(parsed)).toEqual(["time", "level", "msg", "service"]);
    expect(parsed.level).toBe("warn");
  });

  it("prefers the request ID the caller holds and drops a malformed one", () => {
    const bound = contextWithRequestId(ROOT_CONTEXT, "from-context");

    expect(JSON.parse(formatLogLine("info", "m", { request_id: "from-caller" }, { context: bound })).request_id)
      .toBe("from-caller");
    expect(JSON.parse(formatLogLine("info", "m", { request_id: "bad id\n" }, { context: bound })).request_id)
      .toBe("from-context");
    expect(JSON.parse(formatLogLine("info", "m", { request_id: "bad id\n" }, { context: ROOT_CONTEXT })))
      .not.toHaveProperty("request_id");
  });

  it("never lets a field overwrite a shared one", () => {
    const parsed = JSON.parse(formatLogLine("error", "real", {
      time: "x", level: "debug", msg: "fake", service: "other", trace_id: "f".repeat(32), span_id: "e".repeat(16), skipped: undefined,
    }, { now, context: ROOT_CONTEXT }));

    expect(parsed).toEqual({ time: now.toISOString(), level: "error", msg: "real", service: "account-center" });
  });

  it("takes the service from OTEL_SERVICE_NAME", () => {
    vi.stubEnv("OTEL_SERVICE_NAME", "account-center-sandbox");
    expect(JSON.parse(formatLogLine("info", "m", {}, { context: ROOT_CONTEXT })).service).toBe("account-center-sandbox");
    vi.stubEnv("OTEL_SERVICE_NAME", "  ");
    expect(JSON.parse(formatLogLine("info", "m", {}, { context: ROOT_CONTEXT })).service).toBe("account-center");
  });

  it("writes one line to stdout for every level", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    log("debug", "a");
    logger.info("b");
    logger.warn("c");
    logger.error("d", { event: "d" });

    expect(write).toHaveBeenCalledTimes(4);
    const lines = write.mock.calls.map(([chunk]) => String(chunk));
    expect(lines.every((line) => line.endsWith("\n") && line.indexOf("\n") === line.length - 1)).toBe(true);
    expect(lines.map((line) => JSON.parse(line).level)).toEqual(["debug", "info", "warn", "error"]);
    expect(JSON.parse(lines[3]!)).toMatchObject({ msg: "d", event: "d" });
  });
});

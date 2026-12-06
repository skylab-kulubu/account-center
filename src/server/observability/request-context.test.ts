// @vitest-environment node

import { defaultTextMapGetter, defaultTextMapSetter, propagation, ROOT_CONTEXT, trace, TraceFlags } from "@opentelemetry/api";
import { describe, expect, it } from "vitest";
import {
  contextWithRequestId,
  requestIdFromContext,
  TraceContextWithRequestIdPropagator,
} from "@/server/observability/request-context";

const propagator = new TraceContextWithRequestIdPropagator();
const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

describe("trace context propagator", () => {
  it("carries traceparent, tracestate and X-Request-Id, and nothing else", () => {
    expect(propagator.fields()).toEqual(["traceparent", "tracestate", "x-request-id"]);
  });

  it("extracts the trace and a well-formed request ID", () => {
    const context = propagator.extract(ROOT_CONTEXT, {
      traceparent,
      "x-request-id": "req-1",
      baggage: "user=person@example.com",
    }, defaultTextMapGetter);

    expect(trace.getSpanContext(context)?.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(requestIdFromContext(context)).toBe("req-1");
    expect(propagation.getBaggage(context)).toBeUndefined();
  });

  it.each([["malformed", "req 1\n"], ["repeated", ["a", "b"]]])("ignores a %s request ID", (_label, value) => {
    const context = propagator.extract(ROOT_CONTEXT, { traceparent, "x-request-id": value }, defaultTextMapGetter);
    expect(requestIdFromContext(context)).toBeUndefined();
  });

  it("injects the active span's traceparent and the request ID, never baggage", () => {
    const spanContext = { traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7", traceFlags: TraceFlags.SAMPLED };
    const withBaggage = propagation.setBaggage(ROOT_CONTEXT, propagation.createBaggage({ user: { value: "x" } }));
    const context = contextWithRequestId(trace.setSpanContext(withBaggage, spanContext), "req-1");
    const carrier: Record<string, string> = {};

    propagator.inject(context, carrier, defaultTextMapSetter);

    expect(carrier).toEqual({ traceparent, "x-request-id": "req-1" });
  });

  it("injects nothing without a trace or a request ID", () => {
    const carrier: Record<string, string> = {};
    propagator.inject(ROOT_CONTEXT, carrier, defaultTextMapSetter);
    expect(carrier).toEqual({});
  });
});

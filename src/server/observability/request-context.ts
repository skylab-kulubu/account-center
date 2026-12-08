import {
  context as otelContext,
  type Context,
  type TextMapGetter,
  type TextMapPropagator,
  type TextMapSetter,
} from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { acceptedRequestId, REQUEST_ID_HEADER } from "@/lib/request-id";

/**
 * The context key of the request ID. `Symbol.for`, not `createContextKey`:
 * the instrumentation bundle (where the propagator runs) and each route
 * bundle hold their own copy of this module, and they must still read the
 * same key.
 */
const REQUEST_ID_KEY = Symbol.for("skylab.account-center.request-id");

/** The request ID bound to the given (by default the active) trace context. */
export function requestIdFromContext(context: Context = otelContext.active()): string | undefined {
  const value = context.getValue(REQUEST_ID_KEY);
  return typeof value === "string" ? value : undefined;
}

export function contextWithRequestId(context: Context, requestId: string): Context {
  return context.setValue(REQUEST_ID_KEY, requestId);
}

/**
 * W3C Trace Context (`traceparent`, `tracestate`) and nothing else from the
 * OpenTelemetry propagators: no `baggage`, which could carry personal data
 * across services (sözleşme §2.3). It also carries `X-Request-Id`: Next.js
 * extracts every request's context with the global propagator before any
 * route runs (after the proxy has stamped the header), so the ID becomes part
 * of the request's trace context, and every outgoing call that injects the
 * context (the undici instrumentation does it for each `fetch`) forwards it
 * with the `traceparent` (sözleşme §2.2).
 */
export class TraceContextWithRequestIdPropagator implements TextMapPropagator {
  readonly #traceContext = new W3CTraceContextPropagator();

  inject(context: Context, carrier: unknown, setter: TextMapSetter): void {
    this.#traceContext.inject(context, carrier, setter);
    const requestId = requestIdFromContext(context);
    if (requestId) setter.set(carrier, REQUEST_ID_HEADER, requestId);
  }

  extract(context: Context, carrier: unknown, getter: TextMapGetter): Context {
    const extracted = this.#traceContext.extract(context, carrier, getter);
    const value = getter.get(carrier, REQUEST_ID_HEADER);
    // A repeated header is ambiguous: neither copy is trusted.
    const requestId = acceptedRequestId(Array.isArray(value) ? undefined : value);
    return requestId ? contextWithRequestId(extracted, requestId) : extracted;
  }

  fields(): string[] {
    return [...this.#traceContext.fields(), REQUEST_ID_HEADER];
  }
}

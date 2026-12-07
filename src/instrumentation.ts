import type { Instrumentation } from "next";

/**
 * Server-side OpenTelemetry (gözlemlenebilirlik sözleşmesi §2.3). Only the
 * Node.js runtime: the SDK does not run on the edge, and this app has no edge
 * code. Without `OTEL_EXPORTER_OTLP_ENDPOINT` nothing is exported; trace
 * propagation and the log lines' trace IDs still work.
 */
export async function register() {
  // The positive branch (not an early return) lets the bundler drop the
  // Node-only import from the edge build, as the Next.js guide shows; with an
  // early return webpack still resolves `diagnostics_channel` for the edge.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startTelemetry } = await import("@/server/observability/telemetry");
    await startTelemetry();
  }
}

/**
 * One JSON line per server error, with the request's IDs, so the error can be
 * found next to its trace. Only the route template, the error's type and the
 * digest: an error message may quote input.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { log } = await import("@/server/observability/log");
    const header = request.headers["x-request-id"];
    log("error", "request_error", {
      event: "request_error",
      request_id: typeof header === "string" ? header : undefined,
      method: request.method,
      route: context.routePath,
      route_type: context.routeType,
      error_type: error instanceof Error ? error.name : typeof error,
      digest: errorDigest(error),
    });
  }
};

/** React's digest is a short hash; anything else (a control-flow digest may hold a URL) is left out. */
function errorDigest(error: unknown) {
  if (typeof error !== "object" || error === null || !("digest" in error)) return undefined;
  const digest = String(error.digest);
  return /^[A-Za-z0-9_-]{1,64}$/.test(digest) ? digest : undefined;
}

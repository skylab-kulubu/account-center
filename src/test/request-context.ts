import { context, ROOT_CONTEXT } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { contextWithRequestId } from "@/server/observability/request-context";

/**
 * Runs `work` inside a request's trace context carrying the given request ID,
 * the way Next.js runs a route once `instrumentation.ts` has started
 * telemetry, so a test can check that a log line takes the ID from there.
 */
export async function inRequestContext<T>(requestId: string, work: () => Promise<T>): Promise<T> {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  try {
    return await context.with(contextWithRequestId(ROOT_CONTEXT, requestId), work);
  } finally {
    context.disable();
  }
}

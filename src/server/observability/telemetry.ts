import { context, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { defaultResource, detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
  TracerProvider,
  type Sampler,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace";
import { UndiciInstrumentation, type UndiciRequest } from "@opentelemetry/instrumentation-undici";
import { DEFAULT_SERVICE_NAME, log } from "@/server/observability/log";
import { TraceContextWithRequestIdPropagator } from "@/server/observability/request-context";

type Environment = Readonly<Record<string, string | undefined>>;

function setting(env: Environment, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Traces leave the process only when an OTLP endpoint is configured
 * (sözleşme §2.3): with neither `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` nor
 * `OTEL_EXPORTER_OTLP_ENDPOINT`, or with `OTEL_TRACES_EXPORTER=none`, there
 * is no exporter at all and no network attempt. Propagation and the log
 * lines' trace IDs work either way.
 */
export function tracesExportConfigured(env: Environment): boolean {
  const exporter = (setting(env, "OTEL_TRACES_EXPORTER") ?? "otlp").toLowerCase();
  if (exporter === "none") return false;
  if (exporter !== "otlp") {
    log("warn", "telemetry_exporter_unsupported", { exporter: exporter.slice(0, 32) });
    return false;
  }
  return Boolean(setting(env, "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") ?? setting(env, "OTEL_EXPORTER_OTLP_ENDPOINT"));
}

/** `OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG` as the specification names them; the default is `parentbased_always_on`. */
export function samplerFromEnvironment(env: Environment): Sampler {
  const name = (setting(env, "OTEL_TRACES_SAMPLER") ?? "parentbased_always_on").toLowerCase();
  const argument = Number(setting(env, "OTEL_TRACES_SAMPLER_ARG") ?? "1");
  const ratio = Number.isFinite(argument) && argument >= 0 && argument <= 1 ? argument : 1;
  switch (name) {
    case "always_on":
      return new AlwaysOnSampler();
    case "always_off":
      return new AlwaysOffSampler();
    case "traceidratio":
      return new TraceIdRatioBasedSampler(ratio);
    case "parentbased_always_off":
      return new ParentBasedSampler({ root: new AlwaysOffSampler() });
    case "parentbased_traceidratio":
      return new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(ratio) });
    case "parentbased_always_on":
      return new ParentBasedSampler({ root: new AlwaysOnSampler() });
    default:
      log("warn", "telemetry_sampler_unsupported", { sampler: name.slice(0, 32) });
      return new ParentBasedSampler({ root: new AlwaysOnSampler() });
  }
}

/**
 * A client span's `url.full` without the query, and no `url.query`: a query
 * may carry a code or an address, and traces follow the same rule as logs.
 */
function urlAttributesWithoutQuery(request: UndiciRequest) {
  try {
    const url = new URL(request.path, request.origin);
    return { "url.full": `${url.origin}${url.pathname}`, "url.query": undefined };
  } catch {
    return { "url.full": undefined, "url.query": undefined };
  }
}

export type Telemetry = {
  /** Whether a trace exporter was created (an OTLP endpoint is configured). */
  readonly exportsTraces: boolean;
  shutdown(): Promise<void>;
};

type ExporterLoader = () => Promise<SpanExporter>;

/** Loaded only when an endpoint is configured, so an unconfigured process never even imports the exporter. */
const loadOtlpExporter: ExporterLoader = async () => {
  const { OTLPTraceExporter } = await import("@opentelemetry/exporter-trace-otlp-http");
  // Endpoint, headers, timeout and the rest come from the standard OTEL_EXPORTER_OTLP_* variables.
  return new OTLPTraceExporter();
};

/**
 * Server-side OpenTelemetry for the Node.js runtime (`instrumentation.ts`):
 * a tracer provider, so Next.js records its request spans and extracts an
 * incoming `traceparent`; the propagator above; and the undici
 * instrumentation, which gives every server-side `fetch` (Keycloak, core,
 * SkyNotify) a client span and injects `traceparent` and `X-Request-Id`.
 * Configured with the standard `OTEL_*` variables; `OTEL_SDK_DISABLED=true`
 * turns all of it off.
 */
export async function startTelemetry(
  env: Environment = process.env,
  loadExporter: ExporterLoader = loadOtlpExporter,
): Promise<Telemetry | undefined> {
  if (setting(env, "OTEL_SDK_DISABLED")?.toLowerCase() === "true") return undefined;

  // The undici instrumentation below traces every fetch itself, with the query
  // stripped; Next.js's own fetch span would duplicate it and record the full
  // URL. An explicit value (e.g. "0") is kept.
  if (process.env.NEXT_OTEL_FETCH_DISABLED === undefined) process.env.NEXT_OTEL_FETCH_DISABLED = "1";

  const exportsTraces = tracesExportConfigured(env);
  const spanProcessors: SpanProcessor[] = exportsTraces
    ? [new BatchSpanProcessor({ exporter: await loadExporter() })]
    : [];

  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  propagation.setGlobalPropagator(new TraceContextWithRequestIdPropagator());

  const resource = defaultResource()
    .merge(resourceFromAttributes({ "service.name": DEFAULT_SERVICE_NAME }))
    .merge(detectResources({ detectors: [envDetector] }));
  const provider = new TracerProvider({ resource, sampler: samplerFromEnvironment(env), spanProcessors });
  trace.setGlobalTracerProvider(provider);

  // Subscribes to undici's diagnostics channels as it is constructed (after the provider is global).
  const undici = new UndiciInstrumentation({ startSpanHook: urlAttributesWithoutQuery });
  undici.setTracerProvider(provider);

  return {
    exportsTraces,
    async shutdown() {
      undici.disable();
      await provider.shutdown();
      trace.disable();
      propagation.disable();
      context.disable();
    },
  };
}

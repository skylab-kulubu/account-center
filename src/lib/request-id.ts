/**
 * The request ID every SKY LAB service shares (gözlemlenebilirlik sözleşmesi
 * §2.2): the `X-Request-Id` header, accepted from the caller only in this
 * shape so a log line can never carry injected text; anything else is
 * replaced by a fresh one. The proxy stamps it on the request and the
 * response, and the trace propagator carries it to every outgoing call.
 */
export const REQUEST_ID_HEADER = "x-request-id";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** The incoming value when it is a well-formed request ID, otherwise `undefined`. */
export function acceptedRequestId(value: string | null | undefined): string | undefined {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value) ? value : undefined;
}

/** The caller's request ID when it is well formed, otherwise a new one. */
export function requestIdFor(value: string | null | undefined): string {
  return acceptedRequestId(value) ?? crypto.randomUUID();
}

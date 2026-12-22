import "server-only";

import { clearSessionCookie } from "@/server/auth/http";
import { errorResponse } from "@/server/error-response";

export const ACCOUNT_ACCESS_RETRY_AFTER_SECONDS = 3;

export function accountAccessUnavailableResponse() {
  return errorResponse(
    { error: "temporarily_unavailable" },
    { status: 503, headers: { "Retry-After": String(ACCOUNT_ACCESS_RETRY_AFTER_SECONDS) } },
  );
}

export function authenticationRequiredResponse(clearCookie = false) {
  const response = errorResponse({ error: "authentication_required" }, { status: 401 });
  if (clearCookie) clearSessionCookie(response);
  return response;
}

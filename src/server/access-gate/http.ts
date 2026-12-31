import "server-only";

import { NextResponse } from "next/server";
import { clearSessionCookie, noStore } from "@/server/auth/http";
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

/**
 * `authenticationRequiredResponse` for a form the browser submitted as a page:
 * its JSON would stay on the screen, so the person goes to the login instead
 * and comes back to `returnTo`. `revoked` and `blocked` clear the cookie of a
 * session that has just been ended; a blocked account gets the same "session
 * ended" page as on any other page, not another login.
 */
export function authenticationRequiredRedirect(appUrl: URL, returnTo: string, ended?: "revoked" | "blocked") {
  const login = new URL("/login", appUrl);
  if (ended === "blocked") login.searchParams.set("sessionEnded", "1");
  else login.searchParams.set("returnTo", returnTo);
  const response = NextResponse.redirect(login, 303);
  response.headers.set("Referrer-Policy", "no-referrer");
  if (ended) clearSessionCookie(response);
  return noStore(response);
}

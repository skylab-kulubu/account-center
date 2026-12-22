import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  clearEmbeddedAppCookie,
  clearOidcTransactionCookie,
  clearSessionCookie,
  noStore,
  OIDC_TRANSACTION_COOKIE,
  SESSION_COOKIE,
  setSessionCookie,
  setEmbeddedAppCookie,
} from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { oauthCallbackError } from "@/server/auth/oauth-callback-error";
import { InvalidOidcTransactionError } from "@/server/auth/oidc-flow";
import type { OidcCallbackContext } from "@/server/auth/oidc-flow";
import {
  OidcContractError,
  OidcProviderStageError,
} from "@/server/auth/oidc-protocol";
import { getAuthServices } from "@/server/auth/services";
import { errorResponse } from "@/server/error-response";
import { errorSceneResponse, wantsHtml } from "@/server/error-scene-html";
import { UpstreamSessionExpiredError } from "@/server/auth/sessions";
import { completeSudoReauthentication } from "@/server/auth/sudo-reauthentication";
import { completeYtuLink, YTU_LINK_QUERY } from "@/server/identity/ytu-link";
import {
  AccountAccessBlockedError,
  AccountAccessUnavailableError,
} from "@/server/access-gate/authorization";
import { accountAccessUnavailableResponse } from "@/server/access-gate/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const requestId = requestCorrelationId(request);
  const services = getAuthServices();
  const rateLimit = await services.anonymousRateLimit.consume(request, "callback");
  if (!rateLimit.allowed) {
    // A browser's page load gets the 429 scene, its button starting over (the code in this address is spent); a script keeps the JSON.
    if (wantsHtml(request)) {
      return errorSceneResponse("tooManyRequests", 429, "/", {
        "Retry-After": String(rateLimit.retryAfterSeconds),
      });
    }
    return errorResponse(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } },
    );
  }
  const context: OidcCallbackContext = {};
  try {
    const result = await services.oidc.callback(
      request.nextUrl,
      request.cookies.get(OIDC_TRANSACTION_COOKIE)?.value,
      request.cookies.get(SESSION_COOKIE)?.value,
      requestId,
      context,
    );
    if ("sudoReauthentication" in result) {
      const destination = new URL(result.returnTo, services.config.appUrl);
      if (result.sudoReauthentication === "cancelled") {
        destination.searchParams.set("sudo", "cancelled");
      } else {
        // The fresh ID token becomes a sky-account sudo token here and travels no further.
        destination.searchParams.set("sudo", await completeSudoReauthentication(
          services,
          result.session,
          { authenticatedAt: result.authenticatedAt, idToken: result.freshIdToken },
          requestId,
        ));
      }
      const response = NextResponse.redirect(destination, 303);
      clearOidcTransactionCookie(response);
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("x-request-id", requestId);
      return noStore(response);
    }
    if ("ytuLink" in result) {
      const destination = new URL(result.returnTo, services.config.appUrl);
      destination.searchParams.set(
        YTU_LINK_QUERY,
        await completeYtuLink(services, result.session, result.ytuLink, requestId),
      );
      const response = NextResponse.redirect(destination, 303);
      clearOidcTransactionCookie(response);
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("x-request-id", requestId);
      return noStore(response);
    }
    await services.sessions.revokeHandle(request.cookies.get(SESSION_COOKIE)?.value);
    const response = NextResponse.redirect(new URL(result.returnTo, services.config.appUrl), 303);
    setSessionCookie(response, result.handle, result.absoluteExpiresAt);
    if ("embeddedApp" in result) setEmbeddedAppCookie(response, result.absoluteExpiresAt);
    else clearEmbeddedAppCookie(response);
    clearOidcTransactionCookie(response);
    response.headers.set("x-request-id", requestId);
    response.headers.set("Referrer-Policy", "no-referrer");
    logAuthEvent({ event: "oidc_login_completed", requestId, outcome: "success" });
    return noStore(response);
  } catch (error) {
    const invalidTransaction = error instanceof InvalidOidcTransactionError;
    const blocked = error instanceof AccountAccessBlockedError;
    const unavailable = error instanceof AccountAccessUnavailableError;
    const oauthError = oauthCallbackError(request.nextUrl.searchParams);
    logAuthEvent({
      event: "oidc_login_failed",
      requestId,
      outcome: "failure",
      reason: invalidTransaction
        ? "invalid_transaction"
        : error instanceof OidcContractError || blocked
          ? "contract_blocked"
          : error instanceof UpstreamSessionExpiredError
            ? "upstream_session_expired"
            : "provider_unavailable",
      ...(error instanceof OidcProviderStageError
        ? { providerStage: error.stage }
        : {}),
      ...(context.purpose ? { purpose: context.purpose } : {}),
      ...(oauthError ? { oauthError } : {}),
    });
    if (unavailable) {
      const response = accountAccessUnavailableResponse();
      clearOidcTransactionCookie(response);
      response.headers.set("x-request-id", requestId);
      response.headers.set("Referrer-Policy", "no-referrer");
      return response;
    }
    if (blocked) {
      const response = NextResponse.redirect(
        new URL("/login?sessionEnded=1", services.config.appUrl),
        303,
      );
      clearSessionCookie(response);
      clearOidcTransactionCookie(response);
      response.headers.set("x-request-id", requestId);
      response.headers.set("Referrer-Policy", "no-referrer");
      return noStore(response);
    }
    const destination = new URL("/login", services.config.appUrl);
    destination.searchParams.set("error", invalidTransaction ? "invalid_request" : "unavailable");
    const response = NextResponse.redirect(destination, 303);
    clearOidcTransactionCookie(response);
    response.headers.set("x-request-id", requestId);
    response.headers.set("Referrer-Policy", "no-referrer");
    return noStore(response);
  }
}

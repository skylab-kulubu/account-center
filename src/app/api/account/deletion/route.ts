import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  ACCOUNT_DELETION_PROOF_COOKIE,
  ACCOUNT_DELETION_RECEIPT_COOKIE,
  clearAccountDeletionProofCookie,
  clearAccountDeletionReceiptCookie,
  clearSessionCookie,
  mutationHasExactOrigin,
  noStore,
  requestWantsHtmlNavigation,
  SESSION_COOKIE,
  setAccountDeletionReceiptCookie,
} from "@/server/auth/http";
import { readUrlEncodedBody, RequestBodyError } from "@/server/auth/request-body";
import { requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { errorResponse, forbiddenResponse } from "@/server/error-response";
import { requireAccountSpiSudo, sudoRequiredResponse } from "@/server/auth/sudo-gate";
import { resolveSudoMethods } from "@/server/auth/sudo-methods";
import {
  accountAccessUnavailableResponse,
  authenticationRequiredRedirect,
  authenticationRequiredResponse,
} from "@/server/access-gate/http";
import {
  accountDeletionErrorKind,
  AccountDeletionUnavailableError,
} from "@/server/account-deletion/orchestrator";

export const dynamic = "force-dynamic";

/**
 * Core refused the sudo proof sealed into the intent (`401`), so nothing was
 * accepted. The proof is dropped from the vault like any proof an upstream
 * refuses, the confirmation's proof cookie with it, and the person proves
 * themselves again: the page says so, an API caller gets the same `428`
 * challenge the gate sends. The local receipt cookie is left alone; it is
 * the only handle on this intent's idempotency key and expires with it.
 */
async function sudoRejectedResponse(
  services: ReturnType<typeof getAuthServices>,
  session: { id: string; subject: string },
  htmlNavigation: boolean,
) {
  await services.sudo.clearSudo(session.id).catch(() => undefined);
  if (htmlNavigation) {
    const response = NextResponse.redirect(
      new URL("/delete-account?deletionError=sudo_rejected", services.config.appUrl),
      303,
    );
    clearAccountDeletionProofCookie(response);
    response.headers.set("Referrer-Policy", "no-referrer");
    return noStore(response);
  }
  const availability = await resolveSudoMethods(services, session).catch(() => null);
  const response = availability
    ? sudoRequiredResponse({ reason: "expired", ...availability })
    : errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "3" } });
  clearAccountDeletionProofCookie(response);
  return response;
}

export async function POST(request: NextRequest) {
  const services = getAuthServices();
  const requestId = requestCorrelationId(request);
  const htmlNavigation = requestWantsHtmlNavigation(request);
  if (!mutationHasExactOrigin(request, services.config)) {
    return forbiddenResponse();
  }
  let form: URLSearchParams;
  try {
    form = await readUrlEncodedBody(request, { maxBytes: 1_024, exactContentType: true });
  } catch (error) {
    const status = error instanceof RequestBodyError ? error.status : 400;
    return errorResponse({ error: "invalid_request" }, { status });
  }
  if (!services.accountDeletion) {
    if (htmlNavigation) {
      const response = NextResponse.redirect(
        new URL("/delete-account?deletionError=deletion_unavailable", services.config.appUrl),
        303,
      );
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("Retry-After", "60");
      return noStore(response);
    }
    return errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "60" } });
  }
  const authorization = await services.sessionAccess.authenticateMutation(
    request.cookies.get(SESSION_COOKIE)?.value,
    form.get("csrfToken") ?? undefined,
    { allowRotation: false },
  );
  if (authorization.status === "forbidden") {
    return forbiddenResponse();
  }
  if (authorization.status === "missing") {
    return htmlNavigation
      ? authenticationRequiredRedirect(services.config.appUrl, "/delete-account")
      : authenticationRequiredResponse();
  }
  if (authorization.status === "unavailable") {
    if (!htmlNavigation) return accountAccessUnavailableResponse();
    const response = NextResponse.redirect(
      new URL("/delete-account?deletionError=deletion_unavailable", services.config.appUrl),
      303,
    );
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Retry-After", "3");
    return noStore(response);
  }
  if (authorization.status === "blocked") {
    return htmlNavigation
      ? authenticationRequiredRedirect(services.config.appUrl, "/delete-account", "blocked")
      : authenticationRequiredResponse(true);
  }

  // Sudo mode is the person's re-authentication for this flow, so the last
  // irreversible step refuses to run on a proof that has meanwhile expired or
  // that carries no sky-account token core could verify.
  try {
    const sudo = await requireAccountSpiSudo(services, authorization.value.session, { requestId });
    if (!sudo.ok) {
      if (!htmlNavigation) return sudo.response;
      const response = NextResponse.redirect(
        new URL("/delete-account?deletionError=sudo_required", services.config.appUrl),
        303,
      );
      response.headers.set("Referrer-Policy", "no-referrer");
      return noStore(response);
    }
  } catch {
    if (!htmlNavigation) {
      return errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "3" } });
    }
    const response = NextResponse.redirect(
      new URL("/delete-account?deletionError=deletion_unavailable", services.config.appUrl),
      303,
    );
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Retry-After", "3");
    return noStore(response);
  }

  try {
    const result = await services.accountDeletion.submit({
      session: authorization.value.session,
      proofReference: request.cookies.get(ACCOUNT_DELETION_PROOF_COOKIE)?.value ?? "",
      localReceipt: request.cookies.get(ACCOUNT_DELETION_RECEIPT_COOKIE)?.value ?? "",
      confirmation: form.get("confirmation") ?? "",
    });
    if (!result.receiptExpiresAt) throw new AccountDeletionUnavailableError();
    const response = NextResponse.redirect(
      new URL("/account-deletion", services.config.appUrl),
      303,
    );
    setAccountDeletionReceiptCookie(
      response,
      result.receipt,
      new Date(result.receiptExpiresAt),
    );
    clearAccountDeletionProofCookie(response);
    clearSessionCookie(response);
    response.headers.set("Referrer-Policy", "no-referrer");
    return noStore(response);
  } catch (error) {
    const kind = accountDeletionErrorKind(error);
    if (kind === "sudo_rejected") {
      return sudoRejectedResponse(services, authorization.value.session, htmlNavigation);
    }
    if (kind === "proof" || kind === "confirmation_mismatch") {
      const reason = kind === "proof" ? "proof_expired" : "confirmation_mismatch";
      if (htmlNavigation) {
        const response = NextResponse.redirect(
          new URL(`/delete-account?deletionError=${reason}`, services.config.appUrl),
          303,
        );
        clearAccountDeletionProofCookie(response);
        clearAccountDeletionReceiptCookie(response);
        response.headers.set("Referrer-Policy", "no-referrer");
        return noStore(response);
      }
      return errorResponse({ error: "invalid_request", code: reason }, { status: 400 });
    }
    if (kind === "unavailable") {
      if (!htmlNavigation) {
        return errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "3" } });
      }
      const response = NextResponse.redirect(
        new URL("/account-deletion?recovery=1", services.config.appUrl),
        303,
      );
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("Retry-After", "3");
      return noStore(response);
    }
    if (htmlNavigation) {
      const response = NextResponse.redirect(
        new URL("/delete-account?deletionError=deletion_unavailable", services.config.appUrl),
        303,
      );
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("Retry-After", "3");
      return noStore(response);
    }
    return errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "3" } });
  }
}

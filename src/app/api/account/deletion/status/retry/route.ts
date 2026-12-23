import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  ACCOUNT_DELETION_RECEIPT_COOKIE,
  noStore,
  sessionMutationHasExactOrigin,
  setAccountDeletionReceiptCookie,
} from "@/server/auth/http";
import { getAuthServices } from "@/server/auth/services";
import { errorResponse, forbiddenResponse } from "@/server/error-response";
import { accountDeletionErrorKind } from "@/server/account-deletion/orchestrator";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const services = getAuthServices();
  if (!sessionMutationHasExactOrigin(request, services.config)) {
    return forbiddenResponse();
  }
  if (!services.accountDeletion) {
    return errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "60" } });
  }
  const receipt = request.cookies.get(ACCOUNT_DELETION_RECEIPT_COOKIE)?.value ?? "";
  if (!services.accountDeletion.verifyReceiptCsrf(
    receipt,
    request.headers.get("x-csrf-token") ?? undefined,
  )) {
    return forbiddenResponse();
  }
  try {
    const result = await services.accountDeletion.retry(receipt);
    if (!result.receiptExpiresAt) throw new Error();
    const response = NextResponse.json({
      status: result.status,
      partial: result.partial,
      requestedAt: result.requestedAt,
      updatedAt: result.updatedAt,
      completedAt: result.completedAt,
      awaitingManualStep: result.awaitingManualStep,
      csrfToken: services.accountDeletion.receiptCsrfToken(result.receipt),
    });
    setAccountDeletionReceiptCookie(response, result.receipt, new Date(result.receiptExpiresAt));
    return noStore(response);
  } catch (error) {
    if (accountDeletionErrorKind(error) === "proof") {
      return errorResponse({ error: "invalid_request", code: "deletion_not_retryable" }, { status: 400 });
    }
    return errorResponse({ error: "unavailable" }, { status: 503, headers: { "Retry-After": "3" } });
  }
}

import "server-only";

import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { JUSTIFICATION_MAX_LENGTH } from "@/lib/access-requests";
import type { AccessRequestsPayload } from "@/lib/access-requests";
import {
  accountAccessUnavailableResponse,
  authenticationRequiredResponse,
} from "@/server/access-gate/http";
import { toAccessRequestProblem } from "@/server/access-requests/problem";
import { accessRequestsServiceFor } from "@/server/access-requests/service";
import type { AccessRequestsService } from "@/server/access-requests/service";
import { clearSessionCookie, noStore, SESSION_COOKIE, setSessionCookie } from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { readUtf8Body, RequestBodyError } from "@/server/auth/request-body";
import { getAuthServices } from "@/server/auth/services";
import { CoreAccessRequestError } from "@/server/core/access-requests-client";
import { errorResponse, problemResponse } from "@/server/error-response";
import { authenticateMutation } from "@/server/identity/routes";

/**
 * Browser BFF routes for the person's requests to join a Team (core
 * `docs/access-requests.md`). All need an active session behind the access
 * gate, and to change something the exact configured origin and the
 * session-bound CSRF proof. While core serves no access requests each answers
 * `404`. A justification is neither logged nor kept here; the browser keeps an
 * unsent one in its tab (`@/lib/access-request-draft`).
 */

/** 500 characters of any kind, escaped, fit with room to spare. */
const MAX_BODY_BYTES = 8 * 1_024;

type Services = ReturnType<typeof getAuthServices>;

function serviceOf(services: Services): AccessRequestsService {
  const service = accessRequestsServiceFor(services);
  if (!service) throw new CoreAccessRequestError("not_found");
  return service;
}

/** A Keycloak-side 401 ends the local session like every account route; a core 401 only reports it. */
async function failureResponse(request: NextRequest, services: Services, sessionId: string, error: unknown, title?: string) {
  if (error instanceof RequestBodyError) return errorResponse({ error: "invalid_request" }, { status: error.status });
  const response = problemResponse(request, toAccessRequestProblem(error, title));
  if (response.status !== 401 || error instanceof CoreAccessRequestError) return response;
  try {
    await services.sessions.revokeSession(sessionId);
  } catch {
    logAuthEvent({
      event: "account_session_cleanup",
      requestId: requestCorrelationId(request),
      outcome: "failure",
      reason: "local_session_revocation_failed",
    });
  } finally {
    clearSessionCookie(response);
  }
  return response;
}

/** The subject is a random UUID, so its digest names the person to nobody. */
function personKey(subject: string) {
  return createHash("sha256").update(`account-center:access-request-draft:v1:${subject}`, "utf8").digest("base64url");
}

/** `GET /api/account/access-requests`: the Teams, the person's own requests and the CSRF proof to change them with. */
export async function readAccessRequests(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId: requestCorrelationId(request) },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();
  const { session } = authorization.value;
  try {
    const payload: AccessRequestsPayload = {
      ...await serviceOf(services).read(session),
      person: personKey(session.subject),
      csrfToken: services.sessions.csrfToken(session.id),
    };
    return noStore(NextResponse.json(payload));
  } catch (error) {
    return failureResponse(request, services, session.id, error);
  }
}

/** Runs one change; `204`, or a problem whose `code` says why not. */
async function change(
  request: NextRequest,
  title: string,
  operation: (service: AccessRequestsService, session: { id: string; subject: string }) => Promise<void>,
) {
  const services = getAuthServices();
  const authorization = await authenticateMutation(request, services);
  if (!authorization.ok) return authorization.response;
  const { session, rotatedHandle } = authorization.value;
  let response: NextResponse;
  try {
    await operation(serviceOf(services), session);
    response = noStore(new NextResponse(null, { status: 204 }));
  } catch (error) {
    response = await failureResponse(request, services, session.id, error, title);
    // The cookie is already cleared; a rotated handle would bring it back.
    if (response.status === 401 && !(error instanceof CoreAccessRequestError)) return response;
  }
  if (rotatedHandle) setSessionCookie(response, rotatedHandle, session.absoluteExpiresAt);
  return response;
}

async function newRequestFrom(request: NextRequest) {
  const text = await readUtf8Body(request, { maxBytes: MAX_BODY_BYTES, exactContentType: "application/json" });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new RequestBodyError(400);
  }
  if (typeof body !== "object" || body === null) throw new RequestBodyError(400);
  const { groupId, justification = "" } = body as { groupId?: unknown; justification?: unknown };
  if (typeof groupId !== "string" || typeof justification !== "string") throw new RequestBodyError(400);
  if ([...justification].length > JUSTIFICATION_MAX_LENGTH) throw new CoreAccessRequestError("justification");
  return { groupId, justification: justification.trim() };
}

/** `POST /api/account/access-requests` `{ groupId, justification? }`. */
export function createAccessRequest(request: NextRequest) {
  return change(request, "Talep gönderilemedi", async (service, session) => {
    const { groupId, justification } = await newRequestFrom(request);
    await service.create(session, groupId, justification);
  });
}

/** `DELETE /api/account/access-requests/{id}`: takes a waiting request back. */
export function cancelAccessRequest(request: NextRequest, id: string) {
  return change(request, "Talep geri çekilemedi", (service, session) => service.cancel(session, id));
}

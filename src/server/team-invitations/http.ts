import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isDeclineKey } from "@/lib/team-invitations";
import {
  accountAccessUnavailableResponse,
  authenticationRequiredResponse,
} from "@/server/access-gate/http";
import {
  clearSessionCookie,
  mutationHasExactOrigin,
  noStore,
  SESSION_COOKIE,
  setSessionCookie,
} from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { readUtf8Body, RequestBodyError } from "@/server/auth/request-body";
import { getAuthServices } from "@/server/auth/services";
import { CoreInvitationError } from "@/server/core/invitations-client";
import { errorResponse, problemResponse } from "@/server/error-response";
import { authenticateMutation } from "@/server/identity/routes";
import { toTeamInvitationProblem } from "@/server/team-invitations/problem";
import { teamInvitationsServiceFor } from "@/server/team-invitations/service";

/**
 * Browser BFF routes for team invitations (core `docs/team-invitations.md`).
 * The signed-in ones need an active session behind the access gate, and to
 * change something the exact configured origin and the session-bound CSRF
 * proof. The mail's decline link has no session: its key is the permission.
 */

const MAX_DECLINE_BODY_BYTES = 1_024;

/**
 * `GET /api/account/invitations`: `{ waiting }`, how many invitations wait, for
 * the overview. A hint, never an error: past the session check every failure,
 * and a core without invitations, answers 0 and ends no session.
 */
export async function countTeamInvitations(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId: requestCorrelationId(request) },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();
  const { session } = authorization.value;
  const items = await teamInvitationsServiceFor(services)?.list(session).catch(() => null);
  return noStore(NextResponse.json({ waiting: items?.length ?? 0 }));
}

/** `POST /api/account/invitations/{id}/{accept|decline}`: `204`, or a problem whose `code` says why not. */
export async function answerTeamInvitation(request: NextRequest, id: string, action: string) {
  if (action !== "accept" && action !== "decline") return errorResponse({ error: "not_found" }, { status: 404 });
  const services = getAuthServices();
  const authorization = await authenticateMutation(request, services);
  if (!authorization.ok) return authorization.response;
  const { session, rotatedHandle } = authorization.value;
  const finish = (response: NextResponse) => {
    if (rotatedHandle) setSessionCookie(response, rotatedHandle, session.absoluteExpiresAt);
    return response;
  };
  try {
    const invitations = teamInvitationsServiceFor(services);
    if (!invitations) throw new CoreInvitationError("not_found");
    await invitations[action](session, id);
    return finish(noStore(new NextResponse(null, { status: 204 })));
  } catch (error) {
    const response = problemResponse(request, toTeamInvitationProblem(error, action === "accept" ? "Katılamadın" : "Reddedilemedi"));
    if (response.status !== 401 || error instanceof CoreInvitationError) return finish(response);
    // A Keycloak-side 401 ends the local session like every account route.
    try {
      await services.sessions.revokeSession(session.id);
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
}

async function declineKeyFrom(request: NextRequest): Promise<string> {
  const text = await readUtf8Body(request, { maxBytes: MAX_DECLINE_BODY_BYTES, exactContentType: "application/json" });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new RequestBodyError(400);
  }
  const token = typeof body === "object" && body !== null && "token" in body ? body.token : null;
  if (!isDeclineKey(token)) throw new RequestBodyError(400);
  return token;
}

/**
 * `POST /api/invitations/decline` `{ token }`, without a session: `204`
 * whatever the key, as core answers it. Counted per client address here,
 * because core sees every one of these requests come from Account Center. The
 * key is neither logged nor kept.
 */
export async function declineTeamInvitationByKey(request: NextRequest) {
  const services = getAuthServices();
  if (!mutationHasExactOrigin(request, services.config)) return errorResponse({ error: "forbidden" }, { status: 403 });
  const limit = await services.anonymousRateLimit.consume(request, "invitation_decline");
  const tooMany = (seconds: number) =>
    errorResponse({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(seconds) } });
  if (!limit.allowed) return tooMany(limit.retryAfterSeconds);
  try {
    const token = await declineKeyFrom(request);
    if (!services.coreInvitations) throw new CoreInvitationError("unavailable");
    await services.coreInvitations.declineByKey(token);
    return noStore(new NextResponse(null, { status: 204 }));
  } catch (error) {
    if (error instanceof RequestBodyError) return errorResponse({ error: "invalid_request" }, { status: error.status });
    if (!(error instanceof CoreInvitationError)) throw error;
    if (error.failure === "busy") return tooMany(error.retryAfterSeconds ?? 60);
    return errorResponse({ error: "temporarily_unavailable" }, { status: 503 });
  }
}

import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { accountAccessUnavailableResponse, authenticationRequiredResponse } from "@/server/access-gate/http";
import { noStore, SESSION_COOKIE, sessionMutationHasExactOrigin, setSessionCookie } from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { toInboxProblem } from "@/server/inbox/problem";
import { namesSkyNotify } from "@/server/inbox/service";
import { isDeviceId } from "@/server/skynotify/devices";
import { SkyNotifyInboxError } from "@/server/skynotify/inbox-client";

type DeviceAction = { kind: "list" } | { kind: "remove"; id: string };

function failure(status: number, error: string) {
  return noStore(NextResponse.json({ error }, { status }));
}

/** Keep the device endpoint independent of Core and of the person's sign-in sessions. */
export async function handleDevices(request: NextRequest, action: DeviceAction) {
  const services = getAuthServices();
  const handle = request.cookies.get(SESSION_COOKIE)?.value;
  if (action.kind === "remove" && !sessionMutationHasExactOrigin(request, services.config)) {
    return failure(403, "forbidden");
  }
  const access = action.kind === "list"
    ? await services.sessionAccess.authenticate(handle)
    : await services.sessionAccess.authenticateMutation(handle, request.headers.get("x-csrf-token") ?? undefined, { allowRotation: true });
  if (access.status === "forbidden") return failure(403, "forbidden");
  if (access.status === "unavailable") return accountAccessUnavailableResponse();
  if (access.status !== "active") return authenticationRequiredResponse(access.status === "blocked");

  const { session, rotatedHandle } = access.value;
  const finish = (response: NextResponse) => {
    if (rotatedHandle) setSessionCookie(response, rotatedHandle, session.absoluteExpiresAt);
    return response;
  };
  const client = services.skynotifyDevices;
  if (!client) return finish(failure(503, "devices_unavailable"));
  if (action.kind === "remove" && !isDeviceId(action.id)) return finish(failure(400, "invalid_device"));

  const send = async (token: string) => {
    if (!namesSkyNotify(token)) throw new SkyNotifyInboxError("not_enabled");
    if (action.kind === "list") return noStore(NextResponse.json(await client.listDevices(token)));
    await client.removeDevice(token, action.id);
    return noStore(new NextResponse(null, { status: 204 }));
  };
  try {
    const token = await services.account.accessToken(session);
    try {
      return finish(await send(token));
    } catch (error) {
      if (!(error instanceof SkyNotifyInboxError) || error.failure !== "unauthorized") throw error;
      return finish(await send(await services.account.accessToken(session, { forceRefresh: true })));
    }
  } catch (error) {
    // A SkyNotify refusal leaves the local session intact. Only a Keycloak 401 ends it.
    const problem = toInboxProblem(error);
    if (problem.status === 401 && !(error instanceof SkyNotifyInboxError)) {
      try {
        await services.sessions.revokeSession(session.id);
      } catch {
        logAuthEvent({
          event: "account_session_cleanup", requestId: requestCorrelationId(request),
          outcome: "failure", reason: "local_session_revocation_failed",
        });
      }
      return authenticationRequiredResponse(true);
    }
    // A missing registration returns 204. A 404 means the upstream lacks this route.
    if (problem.status === 404 || problem.code === "inbox_not_enabled") return finish(failure(503, "devices_unavailable"));
    return finish(noStore(NextResponse.json(problem, {
      status: problem.status, headers: { "content-type": "application/problem+json" },
    })));
  }
}

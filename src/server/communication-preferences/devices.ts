import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { accountAccessUnavailableResponse, authenticationRequiredResponse } from "@/server/access-gate/http";
import { noStore, SESSION_COOKIE, sessionMutationHasExactOrigin, setSessionCookie } from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { errorResponse, forbiddenResponse, problemResponse } from "@/server/error-response";
import { namesSkyNotify } from "@/server/inbox/service";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";
import { isDeviceId } from "@/server/skynotify/devices";
import { SkyNotifyInboxError } from "@/server/skynotify/inbox-client";

type DeviceAction = { kind: "list" } | { kind: "remove"; id: string };

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

/** `null`: SkyNotify does not serve devices to this session (no `aud skynotify`, or a version without the route). */
function toDevicesProblem(error: unknown, kind: DeviceAction["kind"]): AccountProblem | null {
  const title = kind === "list" ? "Cihazlar yüklenemedi" : "Cihaz kaldırılamadı";
  if (!(error instanceof SkyNotifyInboxError)) return toAccountProblem(error, title);
  switch (error.failure) {
    case "not_enabled":
    // A missing registration returns 204, so a 404 means the upstream lacks this route.
    case "not_found":
      return null;
    case "unauthorized":
      return { type: `${PROBLEM_BASE}devices-reauthentication`, title: "Yeniden giriş yapman gerekiyor", status: 401, detail: "Oturumunun süresi doldu." };
    case "forbidden":
      return { type: `${PROBLEM_BASE}devices-forbidden`, title, status: 403, detail: "Sorun sürerse yönetim ekibine yaz." };
    case "contract":
      return { type: `${PROBLEM_BASE}devices-contract`, title, status: 502, detail: "Sayfayı yenile." };
    case "rejected":
    case "invalid_input":
      return { type: `${PROBLEM_BASE}devices-rejected`, title, status: 400, detail: "Sayfayı yenile." };
    case "unavailable":
      return { type: `${PROBLEM_BASE}devices-unreachable`, title, status: 503, detail: "Biraz sonra yeniden dene." };
  }
}

/** Keep the device endpoint independent of Core and of the person's sign-in sessions. */
export async function handleDevices(request: NextRequest, action: DeviceAction) {
  const services = getAuthServices();
  const handle = request.cookies.get(SESSION_COOKIE)?.value;
  if (action.kind === "remove" && !sessionMutationHasExactOrigin(request, services.config)) {
    return forbiddenResponse();
  }
  const access = action.kind === "list"
    ? await services.sessionAccess.authenticate(handle)
    : await services.sessionAccess.authenticateMutation(handle, request.headers.get("x-csrf-token") ?? undefined, { allowRotation: true });
  if (access.status === "forbidden") return forbiddenResponse();
  if (access.status === "unavailable") return accountAccessUnavailableResponse();
  if (access.status !== "active") return authenticationRequiredResponse(access.status === "blocked");

  const { session, rotatedHandle } = access.value;
  const finish = (response: NextResponse) => {
    if (rotatedHandle) setSessionCookie(response, rotatedHandle, session.absoluteExpiresAt);
    return response;
  };
  const client = services.skynotifyDevices;
  if (!client) return finish(errorResponse({ error: "devices_unavailable" }, { status: 503 }));
  if (action.kind === "remove" && !isDeviceId(action.id)) return finish(errorResponse({ error: "invalid_device" }, { status: 400 }));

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
    const problem = toDevicesProblem(error, action.kind);
    if (!problem) return finish(errorResponse({ error: "devices_unavailable" }, { status: 503 }));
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
    return finish(problemResponse(request, problem));
  }
}

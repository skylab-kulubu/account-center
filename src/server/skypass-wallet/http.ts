import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { APPLE_WALLET_PASS_TYPE } from "@/lib/skypass-wallet";
import {
  accountAccessUnavailableResponse,
  authenticationRequiredResponse,
} from "@/server/access-gate/http";
import {
  clearSessionCookie,
  noStore,
  SESSION_COOKIE,
  sessionMutationHasExactOrigin,
  setSessionCookie,
} from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { requireAccountSudo } from "@/server/auth/sudo-gate";
import { CoreSkyPassWalletError } from "@/server/core/skypass-wallet-client";
import { forbiddenResponse, problemResponse } from "@/server/error-response";
import {
  appleWalletDisabledProblem,
  appleWalletRevokeDisabledProblem,
  skyPassWalletDisabledProblem,
  toAppleWalletProblem,
  toSkyPassWalletProblem,
} from "@/server/skypass-wallet/problem";
import type { SkyPassWalletProblem } from "@/server/skypass-wallet/problem";
import { skyPassWalletServiceFor } from "@/server/skypass-wallet/service";

/**
 * Browser BFF routes for SkyPass in Google Wallet and Apple Wallet. All are
 * writes (core writes the pass), so they need the exact configured origin
 * and the session-bound CSRF proof, like the club-profile writes.
 *
 * Asking for a save link also needs Sudo mode: the link
 * puts a working door credential with the person's name on whichever Google
 * account saves it first, so a borrowed or hijacked session must not be
 * enough. It is a local `my.` gate (no SPI call), so any fresh proof counts,
 * the Microsoft re-authentication included. Ending the pass does not need
 * Sudo mode, like ending another session: it only protects (a lost phone
 * whose passkey may be the lost device), and misused it costs the person
 * one new link.
 *
 * The Apple pass is the credential itself, a signed file with a code that
 * does not change, so it asks for the same proof.
 *
 * The save link and the pass are answered to the browser that asked and go
 * nowhere else: no log line, no event, no cache (`no-store`).
 */

type Services = ReturnType<typeof getAuthServices>;
type SessionUse = { session: { id: string; absoluteExpiresAt: Date; subject: string }; rotatedHandle?: string };

function withRotatedHandle(response: NextResponse, sessionUse: SessionUse) {
  if (sessionUse.rotatedHandle) {
    setSessionCookie(response, sessionUse.rotatedHandle, sessionUse.session.absoluteExpiresAt);
  }
  return response;
}

/** A Keycloak-side 401 ends the local session like every account route; a core 401 only reports it. */
async function failureResponse(
  request: NextRequest,
  services: Services,
  sessionUse: SessionUse,
  error: unknown,
  problem: SkyPassWalletProblem,
) {
  const response = problemResponse(request, problem);
  if (response.status === 401 && !(error instanceof CoreSkyPassWalletError)) {
    try {
      await services.sessions.revokeSession(sessionUse.session.id);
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
  return withRotatedHandle(response, sessionUse);
}

async function authenticateMutation(request: NextRequest, disabledProblem: SkyPassWalletProblem) {
  const services = getAuthServices();
  if (!sessionMutationHasExactOrigin(request, services.config)) return { ok: false as const, response: forbiddenResponse() };
  const handle = request.cookies.get(SESSION_COOKIE)?.value;
  const authorization = await services.sessionAccess.authenticateMutation(
    handle,
    request.headers.get("x-csrf-token") ?? undefined,
    { allowRotation: true },
  );
  if (authorization.status === "forbidden") return { ok: false as const, response: forbiddenResponse() };
  if (authorization.status === "unavailable") return { ok: false as const, response: accountAccessUnavailableResponse() };
  if (authorization.status === "blocked") return { ok: false as const, response: authenticationRequiredResponse(true) };
  if (authorization.status !== "active") return { ok: false as const, response: authenticationRequiredResponse() };
  const wallet = skyPassWalletServiceFor(services);
  if (!wallet) {
    return {
      ok: false as const,
      response: withRotatedHandle(problemResponse(request, disabledProblem), authorization.value),
    };
  }
  return { ok: true as const, services, wallet, sessionUse: authorization.value as SessionUse };
}

/** `POST /api/account/skypass/wallet/google`: `{ saveUrl }` for the browser to open at once, behind Sudo mode (`428` otherwise). */
export async function createGoogleWalletLink(request: NextRequest) {
  const access = await authenticateMutation(request, skyPassWalletDisabledProblem);
  if (!access.ok) return access.response;
  const { services, wallet, sessionUse } = access;
  try {
    const gate = await requireAccountSudo(services, sessionUse.session, { requestId: requestCorrelationId(request) });
    if (!gate.ok) return withRotatedHandle(gate.response, sessionUse);
    const saveUrl = await wallet.googleSaveUrl(sessionUse.session);
    return withRotatedHandle(noStore(NextResponse.json({ saveUrl })), sessionUse);
  } catch (error) {
    return failureResponse(request, services, sessionUse, error, toSkyPassWalletProblem(error));
  }
}

/** `DELETE /api/account/skypass/wallet/google`: ends the pass (lost or replaced phone). */
export async function revokeGoogleWalletPass(request: NextRequest) {
  const access = await authenticateMutation(request, skyPassWalletDisabledProblem);
  if (!access.ok) return access.response;
  const { services, wallet, sessionUse } = access;
  try {
    await wallet.revokeGoogle(sessionUse.session);
    return withRotatedHandle(noStore(new NextResponse(null, { status: 204 })), sessionUse);
  } catch (error) {
    return failureResponse(request, services, sessionUse, error, toSkyPassWalletProblem(error, "Pas kaldırılamadı"));
  }
}

/** `POST /api/account/skypass/wallet/apple`: the `.pkpass` itself, behind Sudo mode (`428` otherwise). */
export async function createAppleWalletPass(request: NextRequest) {
  const access = await authenticateMutation(request, appleWalletDisabledProblem);
  if (!access.ok) return access.response;
  const { services, wallet, sessionUse } = access;
  try {
    const gate = await requireAccountSudo(services, sessionUse.session, { requestId: requestCorrelationId(request) });
    if (!gate.ok) return withRotatedHandle(gate.response, sessionUse);
    const pass = await wallet.applePass(sessionUse.session);
    return withRotatedHandle(
      noStore(new NextResponse(pass, { status: 200, headers: { "content-type": APPLE_WALLET_PASS_TYPE } })),
      sessionUse,
    );
  } catch (error) {
    return failureResponse(request, services, sessionUse, error, toAppleWalletProblem(error));
  }
}

/** `DELETE /api/account/skypass/wallet/apple`: ends the pass; the file stays on the phone, its code opens nothing. */
export async function revokeAppleWalletPass(request: NextRequest) {
  const access = await authenticateMutation(request, appleWalletRevokeDisabledProblem);
  if (!access.ok) return access.response;
  const { services, wallet, sessionUse } = access;
  try {
    await wallet.revokeApple(sessionUse.session);
    return withRotatedHandle(noStore(new NextResponse(null, { status: 204 })), sessionUse);
  } catch (error) {
    return failureResponse(request, services, sessionUse, error, toAppleWalletProblem(error, "Kart iptal edilemedi", appleWalletRevokeDisabledProblem));
  }
}

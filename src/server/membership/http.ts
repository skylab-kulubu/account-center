import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { accountAccessUnavailableResponse, authenticationRequiredResponse } from "@/server/access-gate/http";
import { noStore, SESSION_COOKIE } from "@/server/auth/http";
import { requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { readMembership } from "@/server/membership/read";

/**
 * `GET /api/account/membership`: the browser's own reading for the strip over
 * every page and for the rows already on screen (`MembershipProvider`). Only
 * the person's own membership; once the session is known, any failure is a
 * `200` without one and the session is never ended by it.
 */
export async function membershipRoute(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId: requestCorrelationId(request) },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();

  return noStore(NextResponse.json(await readMembership(services, authorization.value.session)));
}

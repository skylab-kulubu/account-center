import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { membershipReminderOf } from "@/lib/membership";
import type { MembershipReminderPayload } from "@/lib/membership";
import { accountAccessUnavailableResponse, authenticationRequiredResponse } from "@/server/access-gate/http";
import { noStore, SESSION_COOKIE } from "@/server/auth/http";
import { requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { readMembership } from "@/server/membership/read";

/**
 * `GET /api/account/membership`: the strip over every page. Only what the
 * strip says, and only when core asks for the reminder; once the session is
 * known, any failure is `200 { reminder: null }` and the session is never
 * ended by it.
 */
export async function membershipReminderRoute(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId: requestCorrelationId(request) },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();

  const payload: MembershipReminderPayload = {
    reminder: membershipReminderOf(await readMembership(services, authorization.value.session)),
  };
  return noStore(NextResponse.json(payload));
}

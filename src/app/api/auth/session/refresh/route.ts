import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { clearSessionCookie, mutationHasExactOrigin, noStore, SESSION_COOKIE, setSessionCookie } from "@/server/auth/http";
import { getAuthServices } from "@/server/auth/services";
import { accountAccessUnavailableResponse } from "@/server/access-gate/http";
import { problemResponse } from "@/server/error-response";

export const dynamic = "force-dynamic";

/** The shell reads only the status; the body names the reason. */
function refusal(request: NextRequest, status: 401 | 403, reason: string) {
  return problemResponse(request, {
    type: `https://my.yildizskylab.com/problems/${reason}`,
    title: status === 401 ? "Yeniden giriş yapman gerekiyor" : "Oturum yenilenemedi",
    status,
    detail: status === 401 ? "Oturumunun süresi doldu." : "Sayfayı yenile.",
  });
}

export async function POST(request: NextRequest) {
  const services = getAuthServices();
  const handle = request.cookies.get(SESSION_COOKIE)?.value;
  if (!mutationHasExactOrigin(request, services.config)) {
    return refusal(request, 403, "session-origin-forbidden");
  }
  const authorization = await services.sessionAccess.authenticateMutation(
    handle,
    request.headers.get("x-csrf-token") ?? undefined,
    { allowRotation: true },
  );
  if (authorization.status === "forbidden") return refusal(request, 403, "session-csrf-forbidden");
  if (authorization.status === "missing") return refusal(request, 401, "session-missing");
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") {
    const response = refusal(request, 401, "session-refresh-failed");
    clearSessionCookie(response);
    return response;
  }
  const refreshed = authorization.value;
  const response = new NextResponse(null, { status: 204 });
  if (refreshed.rotatedHandle) {
    setSessionCookie(response, refreshed.rotatedHandle, refreshed.session.absoluteExpiresAt);
  }
  return noStore(response);
}

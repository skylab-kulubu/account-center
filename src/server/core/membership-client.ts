import "server-only";

import { membershipFrom } from "@/lib/membership";
import type { Membership } from "@/lib/membership";

/**
 * Client for core's `GET /v1/users/me/membership` (core
 * `docs/club-membership.md`): the person's own yearly membership, called with
 * their Account Center user token. Transport rules follow `shell-client.ts`
 * (canonical HTTPS origin, no redirects, bounded body, short timeout). No
 * failure shows anything: a core without the route or with
 * the feature off (404), one that is slow or down, an answer that is not the
 * documented one. Nothing is logged: no person, no token, no amount.
 */

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/;
/** Core may ask Keycloak for the person's groups before it answers. No page waits for this read. */
export const MEMBERSHIP_TIMEOUT_MS = 3_000;
const MAX_RESPONSE_BYTES = 16 * 1_024;

/**
 * `"unauthorized"` when core did not accept the bearer, so the caller may refresh the token once;
 * `"unavailable"` when core gave no answer now and may give one later; null when there is nothing to show.
 */
export type CoreMembershipAnswer = Membership | "unauthorized" | "unavailable" | null;

export interface CoreMembershipClient {
  /** Never throws. */
  mine(accessToken: string): Promise<CoreMembershipAnswer>;
}

export class CoreMembershipHttpClient implements CoreMembershipClient {
  constructor(
    private readonly baseUrl: URL,
    private readonly timeoutMs: number = MEMBERSHIP_TIMEOUT_MS,
  ) {
    if (
      baseUrl.protocol !== "https:" ||
      baseUrl.username ||
      baseUrl.password ||
      baseUrl.pathname !== "/" ||
      baseUrl.search ||
      baseUrl.hash
    ) {
      throw new Error("Core API URL must be a canonical credential-free HTTPS origin.");
    }
  }

  async mine(accessToken: string): Promise<CoreMembershipAnswer> {
    if (!BEARER_TOKEN.test(accessToken)) return null;
    try {
      const response = await fetch(new URL("/v1/users/me/membership", this.baseUrl), {
        method: "GET",
        headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 401) return "unauthorized";
        return response.status === 429 || response.status >= 500 ? "unavailable" : null;
      }
      const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (contentType !== "application/json" || (declaredLength > 0 && declaredLength > MAX_RESPONSE_BYTES)) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_RESPONSE_BYTES) return null;
      return membershipFrom(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    } catch {
      return "unavailable";
    }
  }
}

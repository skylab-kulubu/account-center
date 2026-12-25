import "server-only";

import { cache } from "react";
import type { Membership, MembershipPayload } from "@/lib/membership";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { getAuthServices } from "@/server/auth/services";
import type { CoreMembershipClient } from "@/server/core/membership-client";

type Session = { id: string; subject: string };

type Services = {
  account: { accessToken(session: Session, options?: { forceRefresh?: boolean }): Promise<string> };
  coreMembership: CoreMembershipClient | null;
};

/**
 * The person's own yearly membership, with the session's access token, which
 * the browser never sees. No membership, never an error, whenever there is
 * nothing certain to show: without core (`CORE_API_URL` unset), when core does not
 * answer, when no year is set. A core 401 is retried once with a
 * force-refreshed token, as `readShellApps` does. Never kept between
 * requests: a payment recorded now shows on the next page.
 */
export async function readMembership(services: Services, session: Session): Promise<MembershipPayload> {
  const client = services.coreMembership;
  if (!client) return { membership: null, known: true };
  try {
    let answer = await client.mine(await services.account.accessToken(session));
    if (answer === "unauthorized") {
      answer = await client.mine(await services.account.accessToken(session, { forceRefresh: true }));
    }
    if (answer === "unauthorized" || answer === "unavailable") return { membership: null, known: false };
    return { membership: answer, known: true };
  } catch {
    return { membership: null, known: false };
  }
}

/** The same read while a page renders; the page streams it in and does not wait for it. */
export const loadMembership = cache(async (): Promise<Membership | null> => {
  try {
    const authorization = await currentAccountSession();
    if (authorization.status !== "active") return null;
    return (await readMembership(getAuthServices(), authorization.value.session)).membership;
  } catch {
    return null;
  }
});

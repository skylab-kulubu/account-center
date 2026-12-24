import "server-only";

import { cache } from "react";
import type { Membership } from "@/lib/membership";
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
 * the browser never sees. Null, never an error, whenever there is nothing
 * certain to show: without core (`CORE_API_URL` unset), when core does not
 * answer, when no year is set. A core 401 is retried once with a
 * force-refreshed token, as `readShellApps` does. Never kept between
 * requests: a payment recorded now shows on the next page.
 */
export async function readMembership(services: Services, session: Session): Promise<Membership | null> {
  const client = services.coreMembership;
  if (!client) return null;
  try {
    const first = await client.mine(await services.account.accessToken(session));
    if (first !== "unauthorized") return first;
    const second = await client.mine(await services.account.accessToken(session, { forceRefresh: true }));
    return second === "unauthorized" ? null : second;
  } catch {
    return null;
  }
}

/** The same read while a page renders; the page streams it in and does not wait for it. */
export const loadMembership = cache(async (): Promise<Membership | null> => {
  try {
    const authorization = await currentAccountSession();
    if (authorization.status !== "active") return null;
    return await readMembership(getAuthServices(), authorization.value.session);
  } catch {
    return null;
  }
});

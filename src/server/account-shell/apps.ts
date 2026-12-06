import "server-only";

import { cache } from "react";
import { shellCache } from "@/lib/shell-apps";
import type { ShellApp } from "@/lib/shell-apps";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { getAuthServices } from "@/server/auth/services";

/** One per server process: core is asked at most once a minute per person (`src/lib/shell-apps.ts`). */
const shells = shellCache();

type Services = {
  account: { accessToken(session: { id: string; subject: string }): Promise<string> };
  coreShell: { apps(accessToken: string): Promise<ShellApp[] | null> } | null;
};

/**
 * The apps the person may open (core `GET /v1/users/me/shell`), with the
 * session's access token, which the browser never sees. Empty, never an
 * error, without core (`CORE_API_URL` unset), without an active session, or
 * when core does not answer: the brand then stays a plain link and the
 * Uygulamalar page leaves its "open" card out. Exported for the unit tests.
 */
export async function readShellApps(
  services: Services,
  session: { id: string; subject: string },
  store = shells,
): Promise<readonly ShellApp[]> {
  const client = services.coreShell;
  if (!client) return [];
  try {
    const apps = await store.get(session.subject, async () => client.apps(await services.account.accessToken(session)));
    return apps ?? [];
  } catch {
    return [];
  }
}

/** The same read, once while a page renders: the top bar's launcher and the Uygulamalar page share it. */
export const loadShellApps = cache(async (): Promise<readonly ShellApp[]> => {
  try {
    const authorization = await currentAccountSession();
    if (authorization.status !== "active") return [];
    return await readShellApps(getAuthServices(), authorization.value.session);
  } catch {
    return [];
  }
});

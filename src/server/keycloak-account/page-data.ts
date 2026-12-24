import "server-only";

import { redirect } from "next/navigation";
import { getAuthServices } from "@/server/auth/services";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { loginRedirectPath } from "@/server/access-gate/login-redirect";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";
import type { AccountOverview } from "@/server/keycloak-account/types";

export type AccountPageData<T> =
  | { ok: true; value: T }
  | { ok: false; problem: AccountProblem };

async function load<T>(
  select: (
    services: ReturnType<typeof getAuthServices>,
    session: { id: string; subject: string },
  ) => Promise<T>,
): Promise<AccountPageData<T>> {
  const services = getAuthServices();
  const authorization = await currentAccountSession();
  if (authorization.status === "blocked") redirect("/api/auth/session/end");
  if (authorization.status === "unavailable") redirect("/api/auth/unavailable");
  if (authorization.status !== "active") redirect(await loginRedirectPath());
  try {
    return { ok: true, value: await select(services, authorization.value.session) };
  } catch (error) {
    return { ok: false, problem: toAccountProblem(error) };
  }
}

export function loadOverview(): Promise<AccountPageData<AccountOverview>> {
  return load((services, session) => services.account.overview(session));
}

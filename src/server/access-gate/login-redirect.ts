import "server-only";

import { headers } from "next/headers";
import { RETURN_TO_HEADER } from "@/lib/login-redirect";
import { normalizeReturnTo } from "@/lib/return-query";

/**
 * Where a page sends a person whose session is over: the login, which brings
 * them back to the page they asked for. A layout cannot read its own address,
 * so the proxy says which page it is (`RETURN_TO_HEADER`); without it, or with
 * an address off the closed list, the way back is Ana sayfa.
 */
export async function loginRedirectPath() {
  const returnTo = normalizeReturnTo((await headers()).get(RETURN_TO_HEADER));
  return `/login?returnTo=${encodeURIComponent(returnTo)}`;
}

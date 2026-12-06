import "server-only";

import { shellAppsFrom } from "@/lib/shell-apps";
import type { ShellApp } from "@/lib/shell-apps";

/**
 * Client for core's `GET /v1/users/me/shell` (core `docs/shell.md`): the apps
 * the person may open, for the launcher in the top bar and the Uygulamalar
 * page. Called with the person's own Account Center user token. Transport
 * rules follow `profile-client.ts` (canonical HTTPS origin, no redirects,
 * bounded body), with a short timeout: the launcher is a convenience, and
 * every failure answers null so the shell looks as it did before. Nothing is
 * logged: no person, no token, no address.
 */

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/;
export const SHELL_TIMEOUT_MS = 2_000;
const MAX_RESPONSE_BYTES = 16 * 1_024;

/**
 * The person's apps in the catalog's order; `"unauthorized"` when core did not accept the bearer (401,
 * so the caller may refresh the token once, as the other core clients do); null on any other failure.
 */
export type CoreShellAnswer = ShellApp[] | "unauthorized" | null;

export interface CoreShellClient {
  /** Never throws. */
  apps(accessToken: string): Promise<CoreShellAnswer>;
}

export class CoreShellHttpClient implements CoreShellClient {
  constructor(
    private readonly baseUrl: URL,
    private readonly timeoutMs: number = SHELL_TIMEOUT_MS,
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

  async apps(accessToken: string): Promise<CoreShellAnswer> {
    if (!BEARER_TOKEN.test(accessToken)) return null;
    try {
      const response = await fetch(new URL("/v1/users/me/shell", this.baseUrl), {
        method: "GET",
        headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return response.status === 401 ? "unauthorized" : null;
      }
      const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (contentType !== "application/json" || (declaredLength > 0 && declaredLength > MAX_RESPONSE_BYTES)) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_RESPONSE_BYTES) return null;
      return shellAppsFrom(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    } catch {
      return null;
    }
  }
}

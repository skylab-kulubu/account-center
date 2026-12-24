import "server-only";

import { isDeclineKey, isTeamInvitationId } from "@/lib/team-invitations";
import type { TeamInvitation } from "@/lib/team-invitations";
import { brandCrossBundleError } from "@/server/cross-bundle-error";

/**
 * Client for core's routes of the invited (core `docs/team-invitations.md`):
 * the person's waiting invitations, joining and declining with their own
 * Account Center user token, and declining with the key of the mail's link,
 * without one. Transport rules follow `consents-client.ts`: canonical HTTPS
 * origin, bounded timeouts and bodies, no retries, no redirects,
 * status-and-code-only errors and no upstream body, address or key in errors
 * or logs.
 */

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/;
const REQUEST_TIMEOUT_MS = 8_000;
/** Core gives a join 30 seconds (it writes Keycloak) and finishes it even when the caller hangs up. */
const JOIN_TIMEOUT_MS = 35_000;
const MAX_RESPONSE_BYTES = 256 * 1_024;
const MAX_ITEMS = 500;
const MAX_NAME_LENGTH = 512;
const MAX_RETRY_AFTER_SECONDS = 3_600;
const PATH = "/v1/users/me/invitations";
const DECLINE_PATH = "/v1/invitations/decline";

export type CoreInvitationFailure =
  /** Core did not accept the bearer. */
  | "unauthorized"
  /** Not a person's token, or an account core does not serve. */
  | "forbidden"
  /** `404`: `TEAM_INVITATIONS` is off (every route), or no such invitation waits for the person (one invitation's routes). */
  | "not_found"
  /** `410 invitation_void`: the inviter may no longer add to the Team, or the Team is not there. */
  | "void"
  /** `410 invitation_expired`: the last day has passed. */
  | "expired"
  /** `409 group_limit`: the person is in as many Groups as an add may leave them in. */
  | "group_limit"
  /** `409 team_code_not_unique` or `group_tree_mismatch`: nobody can be added until the club's Group tree is put right. */
  | "team_blocked"
  /** Any other `409`, or `429`: the add cannot be made now; the invitation still waits. */
  | "busy"
  /** Core did not answer, or answered a 5xx. */
  | "unavailable"
  /** A 2xx whose body is not the documented one, or an undocumented refusal. */
  | "contract"
  | "invalid_input";

export class CoreInvitationError extends Error {
  static {
    brandCrossBundleError(this, "CoreInvitationError");
  }

  constructor(
    readonly failure: CoreInvitationFailure,
    /** Whole seconds to wait, for `busy` and `unavailable`, when core said. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`Core invitation request failed: ${failure}.`);
    this.name = "CoreInvitationError";
  }
}

export interface CoreInvitationsClient {
  /** The invitations waiting for one of the person's proven addresses, newest first. */
  list(accessToken: string): Promise<TeamInvitation[]>;
  /** Joins the Team; accepting again what the person accepted changes nothing. */
  accept(accessToken: string, id: string): Promise<void>;
  decline(accessToken: string, id: string): Promise<void>;
  /** Declines with the mail's key. Core's answer never says whether the key was one. */
  declineByKey(key: string): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireBearer(accessToken: string) {
  if (!BEARER_TOKEN.test(accessToken)) throw new CoreInvitationError("invalid_input");
  return `Bearer ${accessToken}`;
}

function requireId(id: string) {
  if (!isTeamInvitationId(id)) throw new CoreInvitationError("invalid_input");
  return id;
}

function retryAfter(value: string | null): number | null {
  if (value === null || !/^\d{1,6}$/.test(value.trim())) return null;
  const seconds = Number(value.trim());
  return seconds >= 1 ? Math.min(seconds, MAX_RETRY_AFTER_SECONDS) : null;
}

async function readBoundedJson(response: Response, accepted: readonly string[], maxBytes = MAX_RESPONSE_BYTES): Promise<unknown> {
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (!contentType || !accepted.includes(contentType) || (declaredLength > 0 && declaredLength > maxBytes)) {
    return undefined;
  }
  try {
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > maxBytes) return undefined;
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

async function codeOf(response: Response): Promise<unknown> {
  const body = await readBoundedJson(response, ["application/problem+json", "application/json"], 16 * 1_024);
  return isRecord(body) ? body.code : undefined;
}

/** Maps a non-2xx answer by status and core's `code`; the problem body is read for `code` only. */
async function failureOf(response: Response): Promise<CoreInvitationError> {
  const { status } = response;
  if (status === 401) return new CoreInvitationError("unauthorized");
  if (status === 403) return new CoreInvitationError("forbidden");
  if (status === 404) return new CoreInvitationError("not_found");
  if (status === 409) {
    const code = await codeOf(response);
    if (code === "group_limit") return new CoreInvitationError("group_limit");
    if (code === "team_code_not_unique" || code === "group_tree_mismatch") return new CoreInvitationError("team_blocked");
  }
  if (status === 409 || status === 429) return new CoreInvitationError("busy", retryAfter(response.headers.get("retry-after")));
  if (status === 410) return new CoreInvitationError(await codeOf(response) === "invitation_expired" ? "expired" : "void");
  if (status >= 500) return new CoreInvitationError("unavailable", retryAfter(response.headers.get("retry-after")));
  return new CoreInvitationError("contract");
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_NAME_LENGTH;
}

/** Core's list, fail-closed: one item outside the contract refuses it all; other members are ignored. */
export function parseInvitationList(value: unknown): TeamInvitation[] {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new CoreInvitationError("contract");
  return value.map((item: unknown) => {
    if (
      !isRecord(item) ||
      !isTeamInvitationId(item.id) ||
      !isName(item.teamName) || !item.teamName ||
      !isName(item.inviterName) ||
      typeof item.expiresAt !== "string" || item.expiresAt.length > 64 || !Number.isFinite(Date.parse(item.expiresAt))
    ) {
      throw new CoreInvitationError("contract");
    }
    return { id: item.id, teamName: item.teamName, inviterName: item.inviterName, expiresAt: item.expiresAt };
  });
}

export class CoreInvitationsHttpClient implements CoreInvitationsClient {
  constructor(private readonly baseUrl: URL) {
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

  async #request(
    method: "GET" | "POST",
    path: string,
    expected: 200 | 204,
    { accessToken, body, timeoutMs = REQUEST_TIMEOUT_MS }: { accessToken?: string; body?: string; timeoutMs?: number },
  ) {
    const headers: Record<string, string> = { accept: "application/json" };
    if (accessToken !== undefined) headers.authorization = requireBearer(accessToken);
    if (body !== undefined) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await fetch(new URL(path, this.baseUrl), {
        method,
        body: body ?? null,
        headers,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new CoreInvitationError("unavailable");
    }
    if (response.status === expected) return expected === 200 ? readBoundedJson(response, ["application/json"]) : undefined;
    if (response.status >= 200 && response.status < 300) throw new CoreInvitationError("contract");
    throw await failureOf(response);
  }

  async list(accessToken: string) {
    return parseInvitationList(await this.#request("GET", PATH, 200, { accessToken }));
  }

  async accept(accessToken: string, id: string) {
    const answer = await this.#request("POST", `${PATH}/${requireId(id)}/accept`, 200, { accessToken, timeoutMs: JOIN_TIMEOUT_MS });
    if (!isRecord(answer) || answer.status !== "accepted") throw new CoreInvitationError("contract");
  }

  async decline(accessToken: string, id: string) {
    await this.#request("POST", `${PATH}/${requireId(id)}/decline`, 204, { accessToken });
  }

  async declineByKey(key: string) {
    if (!isDeclineKey(key)) throw new CoreInvitationError("invalid_input");
    await this.#request("POST", DECLINE_PATH, 204, { body: JSON.stringify({ token: key }) });
  }
}

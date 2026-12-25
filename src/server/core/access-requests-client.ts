import "server-only";

import { accessRequestStatuses, isAccessRequestId } from "@/lib/access-requests";
import type { AccessRequest, AccessRequestStatus, AccessRequestTarget, AccessRequestTargetState } from "@/lib/access-requests";
import { brandCrossBundleError } from "@/server/cross-bundle-error";

/**
 * Client for core's routes of the person who asks to join a Team (core
 * `docs/access-requests.md`), called with their own Account Center user token.
 * Transport rules follow `consents-client.ts`: canonical HTTPS origin, bounded
 * timeouts and bodies, no retries, no redirects, status-and-code-only errors
 * and no upstream body or justification in errors or logs.
 */

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 512 * 1_024;
const MAX_ITEMS = 1_000;
const MAX_TEXT_LENGTH = 1_024;
const MAX_RETRY_AFTER_SECONDS = 3_600;
const TARGETS_PATH = "/v1/access-requests/targets";
const MINE_PATH = "/v1/users/me/access-requests";

/** Core's refusals the person can do something about, by its `code`. */
const refusals = {
  access_request_target: "target",
  access_request_justification: "justification",
  access_request_member: "member",
  access_request_open: "open",
  access_request_closed: "closed",
  access_request_limit: "limit",
  access_request_rate: "rate",
  access_request_cooldown: "cooldown",
} as const;

export type CoreAccessRequestFailure =
  | (typeof refusals)[keyof typeof refusals]
  /** Core did not accept the bearer. */
  | "unauthorized"
  /** Not a person's token, or an account core does not serve. */
  | "forbidden"
  /** `404`: `ACCESS_REQUESTS` is off (every route), or no such request of the person's. */
  | "not_found"
  /** Core did not answer, answered a 5xx, or a `429` of its own. */
  | "unavailable"
  /** A 2xx whose body is not the documented one, or an undocumented refusal. */
  | "contract"
  | "invalid_input";

export class CoreAccessRequestError extends Error {
  static {
    brandCrossBundleError(this, "CoreAccessRequestError");
  }

  constructor(
    readonly failure: CoreAccessRequestFailure,
    /** Whole seconds to wait, for `unavailable`, when core said. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`Core access request failed: ${failure}.`);
    this.name = "CoreAccessRequestError";
  }
}

export interface CoreAccessRequestsClient {
  /** The Teams a request may name, in tree order, with what the person is to each. */
  targets(accessToken: string): Promise<AccessRequestTarget[]>;
  /** The waiting requests and those that ended in the last 90 days, newest first. */
  list(accessToken: string): Promise<AccessRequest[]>;
  create(accessToken: string, groupId: string, justification: string): Promise<void>;
  /** Takes a waiting request back; again changes nothing. */
  cancel(accessToken: string, id: string): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

/** Maps a non-2xx answer by core's `code`, then by status; the problem body is read for `code` only. */
async function failureOf(response: Response): Promise<CoreAccessRequestError> {
  const { status } = response;
  if (status === 401) return new CoreAccessRequestError("unauthorized");
  if (status === 403) return new CoreAccessRequestError("forbidden");
  if (status === 404) return new CoreAccessRequestError("not_found");
  if (status < 500) {
    const body = await readBoundedJson(response, ["application/problem+json", "application/json"], 16 * 1_024);
    const code = isRecord(body) && typeof body.code === "string" ? body.code : "";
    if (Object.hasOwn(refusals, code)) return new CoreAccessRequestError(refusals[code as keyof typeof refusals]);
  }
  if (status >= 500 || status === 429) return new CoreAccessRequestError("unavailable", retryAfter(response.headers.get("retry-after")));
  return new CoreAccessRequestError("contract");
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
}

function isInstant(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
}

function itemsOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > MAX_ITEMS || !value.every(isRecord)) throw new CoreAccessRequestError("contract");
  return value;
}

const targetStates: readonly unknown[] = ["member", "pending", "requestable"] satisfies AccessRequestTargetState[];

/**
 * Core's targets, fail-closed, as a tree in the order of its paths. Core sorts
 * the paths as text, which puts `/A-B` between `/A` and `/A/C`; here a Team is
 * followed by its own Sub-teams. A Team is named as in core's mails.
 */
export function parseTargets(value: unknown): AccessRequestTarget[] {
  const items = itemsOf(value).map(({ id, code, path, displayName, state, requestableFrom }) => {
    const tr = isRecord(displayName) ? displayName.tr : undefined;
    if (
      !isAccessRequestId(id) || !isText(code) || !isText(path) || !path.startsWith("/") ||
      (tr !== undefined && tr !== "" && !isText(tr)) || !targetStates.includes(state) ||
      (requestableFrom !== undefined && !isInstant(requestableFrom))
    ) {
      throw new CoreAccessRequestError("contract");
    }
    return {
      groupId: id,
      name: tr && tr !== code ? `${code} · ${tr}` : code,
      path,
      state: state as AccessRequestTargetState,
      requestableFrom: requestableFrom ?? null,
    };
  });
  const inTreeOrder = items.toSorted((a, b) => {
    const [left, right] = [a.path.split("/"), b.path.split("/")];
    const at = left.findIndex((name, index) => name !== right[index]);
    if (at === -1) return left.length - right.length;
    return right[at] === undefined ? 1 : left[at]!.localeCompare(right[at], "tr");
  });
  return inTreeOrder.map(({ path, ...target }) => ({
    ...target,
    depth: items.filter((above) => path.startsWith(`${above.path}/`)).length,
  }));
}

/** Core's list of the person's own requests, fail-closed. */
export function parseRequests(value: unknown): AccessRequest[] {
  return itemsOf(value).map(({ id, teamName, justification, status, createdAt, expiresAt }) => {
    if (
      !isAccessRequestId(id) || !isText(teamName) ||
      (justification !== undefined && justification !== "" && !isText(justification)) ||
      !(accessRequestStatuses as readonly unknown[]).includes(status) || !isInstant(createdAt) || !isInstant(expiresAt)
    ) {
      throw new CoreAccessRequestError("contract");
    }
    return { id, teamName, justification: justification ?? "", status: status as AccessRequestStatus, createdAt, expiresAt };
  });
}

export class CoreAccessRequestsHttpClient implements CoreAccessRequestsClient {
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

  async #request(accessToken: string, method: "GET" | "POST" | "DELETE", path: string, expected: 200 | 201 | 204, body?: unknown) {
    if (!BEARER_TOKEN.test(accessToken)) throw new CoreAccessRequestError("invalid_input");
    let response: Response;
    try {
      response = await fetch(new URL(path, this.baseUrl), {
        method,
        body: body === undefined ? null : JSON.stringify(body),
        headers: {
          accept: "application/json",
          authorization: `Bearer ${accessToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new CoreAccessRequestError("unavailable");
    }
    if (response.status === expected) return response;
    if (response.status >= 200 && response.status < 300) throw new CoreAccessRequestError("contract");
    throw await failureOf(response);
  }

  async targets(accessToken: string) {
    return parseTargets(await readBoundedJson(await this.#request(accessToken, "GET", TARGETS_PATH, 200), ["application/json"]));
  }

  async list(accessToken: string) {
    return parseRequests(await readBoundedJson(await this.#request(accessToken, "GET", MINE_PATH, 200), ["application/json"]));
  }

  async create(accessToken: string, groupId: string, justification: string) {
    if (!isAccessRequestId(groupId)) throw new CoreAccessRequestError("invalid_input");
    await this.#request(accessToken, "POST", MINE_PATH, 201, { groupId, ...(justification ? { justification } : {}) });
  }

  async cancel(accessToken: string, id: string) {
    if (!isAccessRequestId(id)) throw new CoreAccessRequestError("invalid_input");
    await this.#request(accessToken, "DELETE", `${MINE_PATH}/${id}`, 204);
  }
}

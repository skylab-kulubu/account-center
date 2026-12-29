import "server-only";

import {
  INBOX_PAGE_SIZE,
  isInboxCursor,
  isInboxItemAction,
  isInboxItemId,
  parseInboxCounts,
  parseInboxItem,
  parseInboxPage,
} from "@/lib/inbox";
import type { InboxCounts, InboxItem, InboxItemAction, InboxPage } from "@/lib/inbox";
import { brandCrossBundleError } from "@/server/cross-bundle-error";
import { log } from "@/server/observability/log";
import { isDeviceId, parseDevices } from "@/server/skynotify/devices";

/**
 * Client for SkyNotify's person endpoints (`/v1/me/inbox…`, skynotify-backend
 * `docs/inbox.md`), called with the person's own Account Center user token:
 * SkyNotify wants `aud ∋ skynotify` (from Keycloak) and a
 * person's token, no role. Transport rules follow the core clients: an
 * HTTPS base, bounded timeouts and bodies, no retries, no redirects,
 * status-and-code-only errors and no upstream body in errors or logs.
 */

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/;
const REQUEST_TIMEOUT_MS = 5_000;
/** 100 items of at most 200 + 1000 + 2048 characters fit well inside this. */
const MAX_RESPONSE_BYTES = 512 * 1_024;
/** A person has a handful of addresses; a longer `undeliverable` list is not the documented answer. */
const MAX_UNDELIVERABLE = 50;
const MAX_ADDRESS_LENGTH = 320;

export type SkyNotifyInboxFailure =
  /** SkyNotify did not accept the bearer (no `aud skynotify`, expired). */
  | "unauthorized"
  /** A refusal of the caller (a service account's token, the account access gate). */
  | "forbidden"
  /** The item is not the person's, or gone. */
  | "not_found"
  /** SkyNotify refused the request itself (a cursor it does not know). */
  | "rejected"
  /** SkyNotify did not answer, or answered a 5xx of its own. */
  | "unavailable"
  /** A 2xx whose body is not the documented one. */
  | "contract"
  /** The session's token does not name SkyNotify yet (no `aud skynotify`): nothing was sent. */
  | "not_enabled"
  | "invalid_input";

export class SkyNotifyInboxError extends Error {
  static {
    brandCrossBundleError(this, "SkyNotifyInboxError");
  }

  constructor(readonly failure: SkyNotifyInboxFailure) {
    super(`SkyNotify inbox request failed: ${failure}.`);
    this.name = "SkyNotifyInboxError";
  }
}

export interface SkyNotifyInboxClient {
  list(accessToken: string, cursor?: string): Promise<InboxPage>;
  counts(accessToken: string): Promise<InboxCounts>;
  mark(accessToken: string, id: string, action: InboxItemAction): Promise<InboxItem>;
  /** `read-all` marks every unarchived item read (and seen), `seen-all` seen. */
  markAll(accessToken: string, action: "read-all" | "seen-all"): Promise<number>;
}

/**
 * `GET /v1/me/email-delivery` (skynotify-backend `docs`):
 * the person's own suppressed addresses. Only the address is used; `since`
 * is checked for shape and dropped.
 */
export interface SkyNotifyEmailDeliveryClient {
  undeliverableAddresses(accessToken: string): Promise<string[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireBearer(accessToken: string) {
  if (!BEARER_TOKEN.test(accessToken)) throw new SkyNotifyInboxError("invalid_input");
  return `Bearer ${accessToken}`;
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (contentType !== "application/json" || (declaredLength > 0 && declaredLength > MAX_RESPONSE_BYTES)) {
    return undefined;
  }
  try {
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_RESPONSE_BYTES) return undefined;
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

function failureOf(status: number): SkyNotifyInboxError {
  if (status === 401) return new SkyNotifyInboxError("unauthorized");
  if (status === 403) return new SkyNotifyInboxError("forbidden");
  if (status === 404) return new SkyNotifyInboxError("not_found");
  if (status >= 400 && status < 500) return new SkyNotifyInboxError("rejected");
  return new SkyNotifyInboxError("unavailable");
}

/** The base must be HTTPS without credentials, query or fragment; a path (`/api/skynotify`) is kept. */
export function skyNotifyBaseUrl(value: URL): URL {
  if (value.protocol !== "https:" || value.username || value.password || value.search || value.hash) {
    throw new Error("SkyNotify API URL must be a credential-free HTTPS URL without query or fragment.");
  }
  const base = new URL(value.href);
  if (!base.pathname.endsWith("/")) base.pathname = `${base.pathname}/`;
  return base;
}

export class SkyNotifyInboxHttpClient implements SkyNotifyInboxClient, SkyNotifyEmailDeliveryClient {
  readonly #base: URL;

  constructor(baseUrl: URL) {
    this.#base = skyNotifyBaseUrl(baseUrl);
  }

  async #request(method: "GET" | "POST" | "DELETE", path: string, accessToken: string): Promise<unknown> {
    const authorization = requireBearer(accessToken);
    let response: Response;
    try {
      response = await fetch(new URL(path, this.#base), {
        method,
        headers: { accept: "application/json", authorization },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new SkyNotifyInboxError("unavailable");
    }
    if (method === "DELETE" && response.status === 204) return;
    if (method !== "DELETE" && response.status === 200) {
      const body = await readBoundedJson(response);
      if (body === undefined) throw new SkyNotifyInboxError("contract");
      return body;
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.status >= 200 && response.status < 300) throw new SkyNotifyInboxError("contract");
    throw failureOf(response.status);
  }

  async list(accessToken: string, cursor?: string) {
    if (cursor !== undefined && !isInboxCursor(cursor)) throw new SkyNotifyInboxError("invalid_input");
    const query = new URLSearchParams({ limit: String(INBOX_PAGE_SIZE) });
    if (cursor !== undefined) query.set("cursor", cursor);
    const page = parseInboxPage(await this.#request("GET", `v1/me/inbox?${query}`, accessToken));
    if (!page) throw new SkyNotifyInboxError("contract");
    // The numbers only: what an item says, whose it is and its ID stay out of the log.
    if (page.skipped) log("warn", "inbox_items_skipped", { skipped: page.skipped.count, shown: page.items.length });
    return page;
  }

  async counts(accessToken: string) {
    const counts = parseInboxCounts(await this.#request("GET", "v1/me/inbox/counts", accessToken));
    if (!counts) throw new SkyNotifyInboxError("contract");
    return counts;
  }

  async mark(accessToken: string, id: string, action: InboxItemAction) {
    if (!isInboxItemId(id) || !isInboxItemAction(action)) throw new SkyNotifyInboxError("invalid_input");
    const item = parseInboxItem(await this.#request("POST", `v1/me/inbox/${encodeURIComponent(id)}/${action}`, accessToken));
    if (!item) throw new SkyNotifyInboxError("contract");
    return item;
  }

  async markAll(accessToken: string, action: "read-all" | "seen-all") {
    if (action !== "read-all" && action !== "seen-all") throw new SkyNotifyInboxError("invalid_input");
    const body = await this.#request("POST", `v1/me/inbox/${action}`, accessToken);
    if (!isRecord(body) || typeof body.updated !== "number" || !Number.isSafeInteger(body.updated) || body.updated < 0) {
      throw new SkyNotifyInboxError("contract");
    }
    return body.updated;
  }

  async listDevices(accessToken: string) {
    const devices = parseDevices(await this.#request("GET", "v1/me/devices", accessToken));
    if (!devices) throw new SkyNotifyInboxError("contract");
    // The numbers only: which device it is and whose stay out of the log.
    if (devices.skipped) log("warn", "devices_skipped", { skipped: devices.skipped, shown: devices.items.length });
    return devices;
  }

  async removeDevice(accessToken: string, id: string) {
    if (!isDeviceId(id)) throw new SkyNotifyInboxError("invalid_input");
    await this.#request("DELETE", `v1/me/devices/${id}`, accessToken);
  }

  async undeliverableAddresses(accessToken: string) {
    const body = await this.#request("GET", "v1/me/email-delivery", accessToken);
    const rows = isRecord(body) ? body.undeliverable : undefined;
    if (!Array.isArray(rows) || rows.length > MAX_UNDELIVERABLE) throw new SkyNotifyInboxError("contract");
    return rows.map((row: unknown) => {
      if (
        !isRecord(row) ||
        typeof row.address !== "string" ||
        row.address.length < 1 ||
        row.address.length > MAX_ADDRESS_LENGTH ||
        typeof row.since !== "string"
      ) throw new SkyNotifyInboxError("contract");
      return row.address;
    });
  }
}

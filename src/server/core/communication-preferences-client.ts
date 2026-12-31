import "server-only";

import {
  COMMUNICATION_CHANNEL,
  isPhoneCategory,
  isPreferenceCategory,
  MAX_PREFERENCE_CHANGES,
  parseCommunicationPreferencesView,
  PHONE_CHANNEL,
  TEAM_WORK_KIND,
} from "@/lib/communication-preferences";
import type {
  AccountCells,
  CommunicationPreferencesView,
  PhonePreferenceChange,
  PreferenceCell,
  PreferenceChange,
} from "@/lib/communication-preferences";
import { brandCrossBundleError } from "@/server/cross-bundle-error";
import { log } from "@/server/observability/log";

/**
 * Client for core `GET/PUT /v1/users/me/communication-preferences` (core
 * `docs/communication-preferences.md`), called with the person's own Account
 * Center user token. Transport rules follow `profile-client.ts`: canonical
 * HTTPS origin, bounded timeouts and bodies, no retries, no redirects,
 * status-and-code-only errors and no upstream body in errors or logs.
 *
 * News uses the e-mail channel. Event switches have their own channel
 * combinations and, like the account's phone switches, can be written even
 * when Core cannot read the team tree.
 */

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/;
const REQUEST_TIMEOUT_MS = 8_000;
/** A screen lists every publicly listed team; generous, still bounded. */
const MAX_RESPONSE_BYTES = 512 * 1_024;
const MAX_RETRY_AFTER_SECONDS = 3_600;
const PATH = "/v1/users/me/communication-preferences";

export type CoreCommunicationPreferencesFailure =
  /** Core did not accept the bearer. */
  | "unauthorized"
  /** A service account's token, or another refusal of the caller. */
  | "forbidden"
  /** The person is being erased or is erased (`communication_preference_subject_inactive`). */
  | "subject_inactive"
  /** `COMMUNICATION_PREFERENCE_KEY` is unset in core: preferences are off (`communication_preferences_unavailable`). */
  | "off"
  /** Keycloak did not answer core the team tree (`communication_preference_teams_unavailable`). */
  | "teams_unavailable"
  /** A team that does not exist or may not be followed (`communication_preference_team_unknown`). */
  | "team_unknown"
  /** Core could not read the change (`communication_preference_invalid`) or refused it otherwise. */
  | "rejected"
  /** Core did not answer, or answered a 5xx of its own. */
  | "unavailable"
  /** A 2xx whose body is not the documented one. */
  | "contract"
  | "invalid_input";

export class CoreCommunicationPreferencesError extends Error {
  static {
    brandCrossBundleError(this, "CoreCommunicationPreferencesError");
  }

  constructor(
    readonly failure: CoreCommunicationPreferencesFailure,
    /** Whole seconds to wait, for `teams_unavailable`, when core said. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`Core communication preferences request failed: ${failure}.`);
    this.name = "CoreCommunicationPreferencesError";
  }
}

export type EventPreferenceChange = { enabled: boolean | null } & (
  | { category: "all" | "event:updates" | "event:reminders" | "event:messages"; channel: "push" }
  | { category: "event:messages"; channel: "email" }
);

/** Every change that names its channel. */
export type ChannelPreferenceChange = EventPreferenceChange | PhonePreferenceChange;

type EventPreferences = {
  pushMaster: PreferenceCell;
  updates: { push: PreferenceCell };
  reminders: { push: PreferenceCell };
  messages: { email: PreferenceCell; push: PreferenceCell };
};

/** Without `eventPreferences` when Core sent none, or sent switches that could not be read. */
export type CorePreferencesView = CommunicationPreferencesView & { eventPreferences?: EventPreferences };

/** On a partial answer Core's empty News fields must never replace the previous screen. */
export type EventPreferenceUpdate = { eventPreferences: EventPreferences } & (
  | { partial: true; account?: AccountCells }
  | ({ partial: false } & CommunicationPreferencesView)
);

export interface CoreCommunicationPreferencesClient {
  read(accessToken: string): Promise<CorePreferencesView>;
  /** Writes the changes on the e-mail channel in one transaction and answers the new screen. */
  update(accessToken: string, changes: PreferenceChange[]): Promise<CorePreferencesView>;
  updateEvents(accessToken: string, changes: readonly ChannelPreferenceChange[]): Promise<EventPreferenceUpdate>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireBearer(accessToken: string) {
  if (!BEARER_TOKEN.test(accessToken)) throw new CoreCommunicationPreferencesError("invalid_input");
  return `Bearer ${accessToken}`;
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

/** Maps a non-2xx answer by status and core's `code`; the problem body is read for `code` only. */
async function failureOf(response: Response): Promise<CoreCommunicationPreferencesError> {
  const { status } = response;
  if (status === 401) return new CoreCommunicationPreferencesError("unauthorized");
  const body = await readBoundedJson(response, ["application/problem+json", "application/json"], 16 * 1_024);
  const code = isRecord(body) && typeof body.code === "string" ? body.code : null;
  if (status === 403) {
    return new CoreCommunicationPreferencesError(
      code === "communication_preference_subject_inactive" ? "subject_inactive" : "forbidden",
    );
  }
  if (status === 503 && code === "communication_preferences_unavailable") return new CoreCommunicationPreferencesError("off");
  if (status === 503 && code === "communication_preference_teams_unavailable") {
    return new CoreCommunicationPreferencesError("teams_unavailable", retryAfter(response.headers.get("retry-after")));
  }
  if (status === 400 && code === "communication_preference_team_unknown") return new CoreCommunicationPreferencesError("team_unknown");
  if (status >= 400 && status < 500) return new CoreCommunicationPreferencesError("rejected");
  return new CoreCommunicationPreferencesError("unavailable");
}

/**
 * The e-mail cell of core's per-channel cell map (`{"email": Cell}`), with
 * `from` made explicit (core leaves it out when the value is the switch's
 * own). Anything else passes through for the shared parser to refuse.
 */
function emailCellOf(channels: unknown) {
  const cell = isRecord(channels) ? channels[COMMUNICATION_CHANNEL] : undefined;
  return isRecord(cell) ? { ...cell, from: cell.from ?? null } : cell;
}

function emailKindsOf(value: unknown) {
  return isRecord(value) ? { duyuru: emailCellOf(value.duyuru), haber: emailCellOf(value.haber) } : value;
}

/** A team's switches: the News kinds and, where core gives one, its work's. */
function emailTeamKindsOf(value: unknown) {
  const news = emailKindsOf(value);
  return isRecord(value) && isRecord(news) && value[TEAM_WORK_KIND] !== undefined
    ? { ...news, [TEAM_WORK_KIND]: emailCellOf(value[TEAM_WORK_KIND]) }
    : news;
}

/** `phone` reads the team work's phone switch too; one that cannot be read is left out. */
function rowOf(value: unknown, depth: number, phone: ((channels: unknown) => PreferenceCell) | null): unknown {
  if (!isRecord(value) || depth > 32) return value;
  const work = isRecord(value.kinds) ? value.kinds[TEAM_WORK_KIND] : undefined;
  const workPhone = phone && isRecord(work) && work[PHONE_CHANNEL] !== undefined ? readable(() => phone(work)) : undefined;
  return {
    groupId: value.groupId,
    code: value.code,
    displayName: value.displayName,
    path: value.path,
    member: value.member,
    hidden: value.hidden ?? false,
    kinds: emailTeamKindsOf(value.kinds),
    ...(workPhone ? { workPhone } : {}),
    children: Array.isArray(value.children) ? value.children.map((child) => rowOf(child, depth + 1, phone)) : value.children,
  };
}

/** What `read` gives, or nothing, logged, when core's switches are not the agreed ones. */
function readable<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof CoreCommunicationPreferencesError)) throw error;
    log("warn", "phone_preferences_unreadable");
    return undefined;
  }
}

/** The account's phone switches; core leaves them out while they are not on. */
function parseAccount(value: Record<string, unknown>): AccountCells | undefined {
  const { account } = value;
  if (account === undefined) return undefined;
  if (!isRecord(account)) throw new CoreCommunicationPreferencesError("contract");
  const master = eventCell(value.master, PHONE_CHANNEL).enabled;
  return {
    membership: eventCell(account.membership, PHONE_CHANNEL, master),
    security: eventCell(account.security, PHONE_CHANNEL, master),
  };
}

/**
 * Read the News e-mail screen and, when present, every Event switch and the
 * phone switches of the account and the team work. They fail apart: switches
 * that cannot be read are left out and logged, and the News screen stays.
 */
export function parseCoreScreen(value: unknown): CorePreferencesView {
  if (
    !isRecord(value) ||
    (value.partial !== undefined && value.partial !== false) ||
    !Array.isArray(value.channels) ||
    !value.channels.includes(COMMUNICATION_CHANNEL) ||
    !Array.isArray(value.teams) ||
    !Array.isArray(value.following)
  ) {
    throw new CoreCommunicationPreferencesError("contract");
  }
  const account = readable(() => parseAccount(value));
  const phone = account
    ? (channels: unknown) => eventCell(channels, PHONE_CHANNEL, eventCell(value.master, PHONE_CHANNEL).enabled)
    : null;
  const projected = {
    ...(account ? { account } : {}),
    master: emailCellOf(value.master),
    club: emailKindsOf(value.club),
    teams: value.teams.map((row) => rowOf(row, 0, phone)),
    following: value.following.map((row) => rowOf(row, 0, null)),
    followable: value.followable,
  };
  const view = parseCommunicationPreferencesView(projected);
  if (!view) throw new CoreCommunicationPreferencesError("contract");
  if (value.events === undefined) return view;
  try {
    return { ...view, eventPreferences: parseEvents(value) };
  } catch (error) {
    if (!(error instanceof CoreCommunicationPreferencesError)) throw error;
    log("warn", "event_preferences_unreadable");
    return view;
  }
}

/** Event and phone switches default to on and never inherit from a team. Only push has a master switch. */
function eventCell(row: unknown, channel: "push" | "email", master = true): PreferenceCell {
  const cell = isRecord(row) ? row[channel] : undefined;
  if (!isRecord(cell)) throw new CoreCommunicationPreferencesError("contract");
  const { explicit, enabled, effective } = cell;
  const origin = explicit === null ? "default" : "explicit";
  if (
    (explicit !== null && typeof explicit !== "boolean") ||
    enabled !== (explicit ?? true) ||
    cell.origin !== origin ||
    effective !== (enabled && master) ||
    cell.from != null
  ) throw new CoreCommunicationPreferencesError("contract");
  return { explicit, enabled, origin, effective, from: null };
}

function parseEvents(value: Record<string, unknown>): EventPreferences {
  if (!isRecord(value.events)) throw new CoreCommunicationPreferencesError("contract");
  const pushMaster = eventCell(value.master, "push");
  const { updates, reminders, messages } = value.events;
  return {
    pushMaster,
    updates: { push: eventCell(updates, "push", pushMaster.enabled) },
    reminders: { push: eventCell(reminders, "push", pushMaster.enabled) },
    messages: { email: eventCell(messages, "email"), push: eventCell(messages, "push", pushMaster.enabled) },
  };
}

function parseEventUpdate(value: unknown): EventPreferenceUpdate {
  if (!isRecord(value) || !isRecord(value.master)) throw new CoreCommunicationPreferencesError("contract");
  if (value.partial !== true) {
    const view = parseCoreScreen(value);
    if (!view.eventPreferences) throw new CoreCommunicationPreferencesError("contract");
    return { ...view, partial: false, eventPreferences: view.eventPreferences };
  }
  const empty = (row: unknown) => isRecord(row) && Object.keys(row).length === 0;
  if (
    !Array.isArray(value.channels) || !value.channels.includes(COMMUNICATION_CHANNEL) ||
    "email" in value.master || !isRecord(value.club) || !empty(value.club.duyuru) || !empty(value.club.haber) ||
    ![value.teams, value.following, value.followable].every((rows) => Array.isArray(rows) && rows.length === 0)
  ) throw new CoreCommunicationPreferencesError("contract");
  const account = parseAccount(value);
  return { partial: true, eventPreferences: parseEvents(value), ...(account ? { account } : {}) };
}

/** The BFF and Core client accept the same pairs, each at most once. */
export function isChannelPreferenceBatch(changes: unknown): changes is ChannelPreferenceChange[] {
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_PREFERENCE_CHANGES) return false;
  const seen = new Set<string>();
  for (const change of changes) {
    if (!isRecord(change) || Object.keys(change).some((key) => !["category", "channel", "enabled"].includes(key))) return false;
    const { category, channel, enabled } = change;
    const valid = channel === "push"
      ? category === "all" || category === "event:updates" || category === "event:reminders" || category === "event:messages" || isPhoneCategory(category)
      : channel === "email" && category === "event:messages";
    if (!valid || (enabled !== null && typeof enabled !== "boolean")) return false;
    const key = `${category}:${channel}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

/** Core's PUT body: at least one item (core `docs/communication-preferences.md`). */
function requestBody(changes: PreferenceChange[]) {
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_PREFERENCE_CHANGES) {
    throw new CoreCommunicationPreferencesError("invalid_input");
  }
  const seen = new Set<string>();
  const items = changes.map((change) => {
    if (!isRecord(change) || ("channel" in change && change.channel !== COMMUNICATION_CHANNEL)) {
      throw new CoreCommunicationPreferencesError("invalid_input");
    }
    const { category, enabled } = change;
    if (!isPreferenceCategory(category) || seen.has(category) || (enabled !== null && typeof enabled !== "boolean")) {
      throw new CoreCommunicationPreferencesError("invalid_input");
    }
    seen.add(category);
    return { category, channel: COMMUNICATION_CHANNEL, enabled };
  });
  return { items };
}

export class CoreCommunicationPreferencesHttpClient implements CoreCommunicationPreferencesClient {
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

  async #request(method: "GET" | "PUT", accessToken: string, body?: string) {
    const authorization = requireBearer(accessToken);
    const headers: Record<string, string> = { accept: "application/json", authorization };
    if (body !== undefined) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await fetch(new URL(PATH, this.baseUrl), {
        method,
        body: body ?? null,
        headers,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new CoreCommunicationPreferencesError("unavailable");
    }
    if (response.status === 200) return readBoundedJson(response, ["application/json"]);
    if (response.status >= 200 && response.status < 300) throw new CoreCommunicationPreferencesError("contract");
    throw await failureOf(response);
  }

  async read(accessToken: string) {
    return parseCoreScreen(await this.#request("GET", accessToken));
  }

  async update(accessToken: string, changes: PreferenceChange[]) {
    const body = await this.#request("PUT", accessToken, JSON.stringify(requestBody(changes)));
    return parseCoreScreen(body);
  }

  async updateEvents(accessToken: string, changes: readonly ChannelPreferenceChange[]) {
    if (!isChannelPreferenceBatch(changes)) throw new CoreCommunicationPreferencesError("invalid_input");
    const items = changes.map(({ category, channel, enabled }) => ({ category, channel, enabled }));
    const body = await this.#request("PUT", accessToken, JSON.stringify({ items }));
    const update = parseEventUpdate(body);
    // The browser shows these switches from the answer: one that lost them says nothing of the write.
    if (!update.account && changes.some(({ category }) => isPhoneCategory(category))) {
      throw new CoreCommunicationPreferencesError("contract");
    }
    return update;
  }
}

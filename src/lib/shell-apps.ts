// Adapted from skymail-frontend src/lib/shell-apps.ts (PR #29, ürün geçişi): same rules, without the photo.
/**
 * The club's app launcher, from core's `GET /v1/users/me/shell` (one answer
 * for every SKY LAB product, as Microsoft 365's suite header gets one list for
 * every app):
 *
 *   { "apps": [{ "id", "name", "description", "icon", "url" }, …],
 *     "profilePicture": { "url" } | null }
 *
 * `apps` holds only what the person may open, in the catalog's order (core's
 * config/shell-apps.json). The brand at the top left becomes a switcher with
 * those apps, drawn as skylcn-ui's SidebarBrand draws its `consoles`, and the
 * Uygulamalar page lists them. Account Center keeps reading the photo from
 * `GET /v1/users/me` (its token carries every claim), so `profilePicture` is
 * not read here.
 *
 * Nothing here may break a page: whenever core does not answer as above (401,
 * 403, 5xx, a timeout, a malformed body), the shell looks as it did before.
 * This module is pure (no server-only marker), so the unit tests and the
 * client brand can load it; the server side is `src/server/account-shell/apps.ts`.
 */
import { CircleUser, ClipboardList, Mail, Send, ShieldCheck, type LucideIcon } from "lucide-react";

/** One app the person may open, as core lists it. */
export type ShellApp = Readonly<{
  id: string;
  name: string;
  description?: string;
  /** A lucide icon's kebab-case name (`shield-check`); see SHELL_APP_ICONS. */
  icon?: string;
  url: string;
}>;

/**
 * Account Center's own row. Its `url` is never followed (the current app is
 * ticked, not linked); "/" keeps it on this site.
 */
export const SELF_APP: ShellApp = {
  id: "account",
  name: "Hesap merkezi",
  description: "Profil, giriş ve güvenlik",
  icon: "circle-user",
  url: "/",
};

/** The catalog's order (core config/shell-apps.json), to put Account Center's own row where it belongs. */
export const CATALOG_ORDER: readonly string[] = ["admin", "forms", "notify", "mail", "account"];

const APP_ID = /^[a-z][a-z0-9-]{0,31}$/;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim() !== "" && value.length <= max ? value.trim() : undefined;

/** An https address, as a string; undefined for anything else (a `javascript:` link never reaches a menu). */
function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The apps in core's answer; null when the answer is not one (no `apps`
 * list). An app without an id, a name or an https address is left out, as is
 * a second app with the same id.
 */
export function shellAppsFrom(body: unknown): ShellApp[] | null {
  if (!body || typeof body !== "object" || !Array.isArray((body as { apps?: unknown }).apps)) return null;
  const seen = new Set<string>();
  const read: ShellApp[] = [];
  for (const raw of (body as { apps: unknown[] }).apps) {
    if (!raw || typeof raw !== "object") continue;
    const app = raw as Record<string, unknown>;
    const id = typeof app.id === "string" && APP_ID.test(app.id) ? app.id : undefined;
    const name = text(app.name, 64);
    const url = httpsUrl(app.url);
    if (!id || !name || !url || seen.has(id)) continue;
    seen.add(id);
    const description = text(app.description, 120);
    const icon = text(app.icon, 64);
    read.push({ id, name, url, ...(description ? { description } : {}), ...(icon ? { icon } : {}) });
  }
  return read;
}

// ---------------------------------------------------------------------------
// The cache: one question to core per person a minute
// ---------------------------------------------------------------------------

/** How long a person's apps are reused (core sends `Cache-Control: private, max-age=60`). */
export const SHELL_TTL_MS = 60_000;
/** How long a failure is reused: core may be back soon, but a hung core costs one wait, not one per page. */
export const SHELL_FAILURE_TTL_MS = 10_000;
/** The most people held at once; past it the oldest go first. */
export const SHELL_CACHE_MAX = 1_000;

type Apps = readonly ShellApp[] | null;

export type ShellCache = { get(key: string, load: () => Promise<Apps>): Promise<Apps> };

/**
 * A process-wide cache by Keycloak subject. It holds the question's promise,
 * so pages asked for at once by one person share one call; a failure (null or
 * a rejection, both read as null) is held for `failureTtl` only.
 */
export function shellCache({
  now = Date.now,
  ttl = SHELL_TTL_MS,
  failureTtl = SHELL_FAILURE_TTL_MS,
  max = SHELL_CACHE_MAX,
}: { now?: () => number; ttl?: number; failureTtl?: number; max?: number } = {}): ShellCache {
  const entries = new Map<string, { expires: number; value: Promise<Apps> }>();
  return {
    get(key, load) {
      const at = now();
      const held = entries.get(key);
      if (held && held.expires > at) return held.value;
      entries.delete(key);
      if (entries.size >= max) {
        for (const [k, entry] of entries) if (entry.expires <= at) entries.delete(k);
        // A Map keeps insertion order: the first key is the oldest.
        while (entries.size >= max) entries.delete(entries.keys().next().value!);
      }
      let value: Promise<Apps>;
      try {
        value = load().catch(() => null);
      } catch {
        value = Promise.resolve(null);
      }
      const entry = { expires: at + ttl, value };
      entries.set(key, entry);
      void value.then((apps) => {
        if (apps === null) entry.expires = Math.min(entry.expires, now() + failureTtl);
      });
      return value;
    },
  };
}

// ---------------------------------------------------------------------------
// Drawing it
// ---------------------------------------------------------------------------

const rank = (id: string) => {
  const at = CATALOG_ORDER.indexOf(id);
  return at === -1 ? CATALOG_ORDER.length : at;
};

/**
 * The switcher's rows: core's apps with Account Center's own row among them
 * (in its catalog place when core left it out). Empty when only Account Center
 * is left: the brand then stays a plain link, as before.
 */
export function launcherApps(apps: readonly ShellApp[], self: ShellApp = SELF_APP): ShellApp[] {
  if (apps.some((app) => app.id === self.id)) return apps.length > 1 ? [...apps] : [];
  const at = apps.findIndex((app) => rank(app.id) > rank(self.id));
  const rows = at === -1 ? [...apps, self] : [...apps.slice(0, at), self, ...apps.slice(at)];
  return rows.length > 1 ? rows : [];
}

/** The apps other than Account Center, for the Uygulamalar page's "open" card. */
export function otherApps(apps: readonly ShellApp[], self: ShellApp = SELF_APP): ShellApp[] {
  return apps.filter((app) => app.id !== self.id);
}

/** core's icon names → lucide icons. An unknown name gets none: the row shows the name's first letter. */
export const SHELL_APP_ICONS: Readonly<Record<string, LucideIcon>> = {
  "shield-check": ShieldCheck,
  "clipboard-list": ClipboardList,
  send: Send,
  mail: Mail,
  "circle-user": CircleUser,
};

import "server-only";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

export function isDeviceId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value) && value !== "00000000-0000-0000-0000-000000000000";
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !UTC.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Only the fields of SkyNotify's public Device. Never forward a registration token or an owner. One
 * unreadable device does not take the others down: it is counted in `skipped`, left out when there is none.
 */
export function parseDevices(body: unknown) {
  if (!isRecord(body) || !Array.isArray(body.items) || body.items.length > 10) return null;
  const items = [];
  let skipped = 0;
  for (const row of body.items) {
    const { id, app, platform, os_permission, app_version, created_at, last_seen_at } = isRecord(row) ? row : {};
    if (
      !isDeviceId(id) || app !== "skyapp" || (platform !== "ios" && platform !== "android") ||
      (os_permission !== "granted" && os_permission !== "denied" && os_permission !== "provisional" && os_permission !== "unknown") ||
      typeof app_version !== "string" || !/^[ -~]{0,64}$/.test(app_version) ||
      !isTimestamp(created_at) || !isTimestamp(last_seen_at)
    ) {
      skipped += 1;
      continue;
    }
    items.push({ id, app, platform, os_permission, app_version, created_at, last_seen_at });
  }
  return skipped > 0 ? { items, skipped } : { items };
}

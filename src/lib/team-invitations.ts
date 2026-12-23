/**
 * Team invitations (core `docs/team-invitations.md`): someone who manages a
 * Team invited an e-mail address to it; the person whose proven address it is
 * joins or declines here. Shared by the BFF and the browser. No server-only
 * imports.
 */

export const TEAM_INVITATIONS_PATH = "/davetler";

/** The page the mail's decline link opens, without a sign-in; the key follows the `#`. */
export const TEAM_INVITATION_DECLINE_PATH = "/davet/reddet";

export type TeamInvitation = {
  id: string;
  teamName: string;
  /** Empty when core may not show it. */
  inviterName: string;
  /** The end of the last day in Istanbul. */
  expiresAt: string;
};

export type TeamInvitationAction = "accept" | "decline";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isTeamInvitationId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** The mail's key: 32 bytes, base64url. It only declines, and only its own invitation. */
const DECLINE_KEY = /^[A-Za-z0-9_-]{43}$/;

export function isDeclineKey(value: unknown): value is string {
  return typeof value === "string" && DECLINE_KEY.test(value);
}

/** The key in the address's `#t=…`, or `null`. */
export function declineKeyOf(hash: string): string | null {
  const key = hash.startsWith("#t=") ? hash.slice(3) : "";
  return isDeclineKey(key) ? key : null;
}

const DAY = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** An instant's day as the mails write it: DD.MM.YYYY in Istanbul. */
export function dayOf(instant: string) {
  return DAY.format(new Date(instant));
}

export function lastDayOf({ expiresAt }: Pick<TeamInvitation, "expiresAt">) {
  return dayOf(expiresAt);
}

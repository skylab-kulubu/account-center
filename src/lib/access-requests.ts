/**
 * Access requests (core `docs/access-requests.md`): the person asks to join a
 * Team, those who manage it decide. Shared by the BFF and the browser. No
 * server-only imports.
 */

/** Characters core takes in a justification. */
export const JUSTIFICATION_MAX_LENGTH = 500;

/** `member`: in the Team or a Sub-team of it, or a Leader over it. */
export type AccessRequestTargetState = "member" | "pending" | "requestable";

/** A Team the person can see here, in tree order. */
export type AccessRequestTarget = {
  groupId: string;
  name: string;
  /** How many of the listed Teams are above it. */
  depth: number;
  state: AccessRequestTargetState;
  /** While a denial still holds: when the Team takes the person's request again. */
  requestableFrom: string | null;
};

export const accessRequestStatuses = ["pending", "approved", "denied", "expired", "cancelled", "void"] as const;
export type AccessRequestStatus = (typeof accessRequestStatuses)[number];

export type AccessRequest = {
  id: string;
  teamName: string;
  /** Empty once the request is over, and when none was written. */
  justification: string;
  status: AccessRequestStatus;
  createdAt: string;
  /** The end of the last day in Istanbul. */
  expiresAt: string;
};

export type AccessRequestsPayload = {
  targets: AccessRequestTarget[];
  requests: AccessRequest[];
  /** The same for one person in every session, and says nothing about them: whose draft the browser kept. */
  person: string;
  csrfToken: string;
};

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isAccessRequestId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

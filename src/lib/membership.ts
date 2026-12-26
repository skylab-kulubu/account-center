/**
 * The person's yearly club membership, from core's
 * `GET /v1/users/me/membership` (core `docs/club-membership.md`). Telling
 * someone who paid that they are not a member is the worst mistake here, so
 * an answer that is not exactly the documented one, or that contradicts
 * itself, is no answer: nothing is shown.
 */

export type MembershipYear = {
  /** "2026–2027", or "2027" for a year within one calendar year. */
  label: string;
  /** The last day that counts, `YYYY-MM-DD`. */
  endsOn: string;
  feeKurus: number;
  /** How to pay, written by the club; null when it wrote nothing. */
  paymentNote: string | null;
};

export type Membership = {
  status: "member" | "not_member";
  year: MembershipYear;
  /**
   * The person's own payment; only a member has one. A member who has just verified the address
   * they paid with has none for the few minutes until core links the record to the account.
   */
  payment: { amountKurus: number; receivedOn: string } | null;
  /** Core asks for the reminder: the person is in a team and is not a member this year. */
  reminder: boolean;
  /** The past years the person was a member of, the newest first. */
  past: string[];
};

/**
 * `GET /api/account/membership`. `known` is false when core gave no answer
 * (slow, down): the browser may ask again later, and says nothing until then.
 */
export type MembershipPayload = { membership: Membership | null; known: boolean };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const LABEL = /^[^\p{Cc}]{1,32}$/u;
/** Core keeps at most 300 characters. */
const MAX_NOTE_LENGTH = 1_000;
const MAX_PAST_YEARS = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLabel(value: unknown): value is string {
  return typeof value === "string" && LABEL.test(value) && value.trim() !== "";
}

function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY.test(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** The note as text, null for none, undefined for anything else. */
function noteFrom(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_NOTE_LENGTH) return undefined;
  return value.trim() || null;
}

function yearFrom(value: unknown): MembershipYear | null {
  if (!isRecord(value) || !isLabel(value.label) || !isDay(value.endsOn) || !isAmount(value.feeKurus)) return null;
  const paymentNote = noteFrom(value.paymentNote);
  if (paymentNote === undefined) return null;
  return { label: value.label, endsOn: value.endsOn, feeKurus: value.feeKurus, paymentNote };
}

function pastFrom(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_PAST_YEARS || !value.every(isLabel)) return null;
  return value;
}

/** The payment, null while core has none to tell, undefined for anything else. */
function paymentFrom(value: unknown): Membership["payment"] | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value) || !isAmount(value.amountKurus) || !isDay(value.receivedOn)) return undefined;
  return { amountKurus: value.amountKurus, receivedOn: value.receivedOn };
}

/** Core's answer, or the same as the BFF passed it on; null for `no_year` and for anything that is not the documented answer. */
export function membershipFrom(value: unknown): Membership | null {
  if (!isRecord(value) || (value.status !== "member" && value.status !== "not_member")) return null;
  const year = yearFrom(value.year);
  const past = pastFrom(value.past);
  if (!year || !past || typeof value.reminder !== "boolean") return null;
  const payment = paymentFrom(value.payment);
  if (payment === undefined) return null;
  if (value.status === "member") return value.reminder ? null : { status: "member", year, payment, reminder: false, past };
  if (payment) return null;
  return { status: "not_member", year, payment: null, reminder: value.reminder, past };
}

/** `2027-08-31` as 31.08.2027. A calendar day, so no time zone is involved. */
export function membershipDay(day: string) {
  return day.replace(DAY, "$3.$2.$1");
}

const LIRA = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const LIRA_KURUS = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 2000 as "20 TL", 2050 as "20,50 TL"; the space does not break, so the amount stays on one line. */
export function membershipAmount(kurus: number) {
  return `${(kurus % 100 === 0 ? LIRA : LIRA_KURUS).format(kurus / 100)}\u00a0TL`;
}

export function membershipStatusText({ status, year }: Membership) {
  return status === "member" ? `Üyesin, son gün ${membershipDay(year.endsOn)}` : "Üye değilsin";
}

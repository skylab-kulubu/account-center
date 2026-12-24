// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  membershipAmount,
  membershipDay,
  membershipFrom,
  membershipReminderFrom,
  membershipReminderOf,
  membershipStatusText,
} from "@/lib/membership";

const year = { label: "2026–2027", startsOn: "2026-09-01", endsOn: "2027-08-31", feeKurus: 2000, paymentNote: "Standa elden" };
const paid = { status: "member", year, payment: { amountKurus: 2000, method: "cash", receivedOn: "2026-12-24" }, reminder: false, past: ["2025–2026"] };
const unpaid = { status: "not_member", year, reminder: true, past: [] };

describe("core's own-membership answer", () => {
  it("reads a member, with the payment and the past years", () => {
    const membership = membershipFrom(paid)!;
    expect(membership).toEqual({
      status: "member",
      year: { label: "2026–2027", endsOn: "2027-08-31", feeKurus: 2000, paymentNote: "Standa elden" },
      payment: { amountKurus: 2000, receivedOn: "2026-12-24" },
      reminder: false,
      past: ["2025–2026"],
    });
    expect(membershipStatusText(membership)).toBe("Üyesin, son gün 31.08.2027");
    expect(membershipReminderOf(membership)).toBeNull();
  });

  it("reads a team member who has not paid, and a registered person who is in no team", () => {
    const reminded = membershipFrom(unpaid)!;
    expect(membershipStatusText(reminded)).toBe("Üye değilsin");
    expect(membershipReminderOf(reminded)).toEqual({ label: "2026–2027", feeKurus: 2000, paymentNote: "Standa elden" });
    const registered = membershipFrom({ ...unpaid, reminder: false })!;
    expect(registered.status).toBe("not_member");
    expect(membershipReminderOf(registered)).toBeNull();
  });

  it("takes a year without a payment note, and members it does not know", () => {
    const bare: Partial<typeof year> = { ...year };
    delete bare.paymentNote;
    expect(membershipFrom({ ...unpaid, year: bare, next: "2027" })?.year.paymentNote).toBeNull();
    expect(membershipFrom({ ...unpaid, year: { ...year, paymentNote: "  " } })?.year.paymentNote).toBeNull();
  });

  it.each([
    ["no year is set", { status: "no_year", reminder: false, past: ["2025–2026"] }],
    ["a status it does not know", { ...unpaid, status: "expired" }],
    ["no year in the answer", { ...unpaid, year: undefined }],
    ["a member without a payment", { ...paid, payment: undefined }],
    ["a member who is reminded", { ...paid, reminder: true }],
    ["a payment on someone who is no member", { ...paid, status: "not_member" }],
    ["no reminder member", { ...unpaid, reminder: undefined }],
    ["a last day that is not a day", { ...unpaid, year: { ...year, endsOn: "31.08.2027" } }],
    ["a fee that is not kuruş", { ...unpaid, year: { ...year, feeKurus: "2000" } }],
    ["a note that is not text", { ...unpaid, year: { ...year, paymentNote: {} } }],
    ["past years that are not names", { ...unpaid, past: [2025] }],
    ["a list", [unpaid]],
    ["nothing", null],
  ])("says nothing for %s", (_name, answer) => {
    expect(membershipFrom(answer)).toBeNull();
  });
});

describe("the strip's own answer", () => {
  it("is a reminder only in the documented shape", () => {
    const reminder = { label: "2026–2027", feeKurus: 2000, paymentNote: null };
    expect(membershipReminderFrom({ reminder })).toEqual(reminder);
    for (const answer of [{ reminder: null }, {}, null, { reminder: { ...reminder, feeKurus: 0 } }, { reminder: { ...reminder, label: "" } }]) {
      expect(membershipReminderFrom(answer)).toBeNull();
    }
  });
});

describe("days and amounts", () => {
  it("writes them the Turkish way", () => {
    expect(membershipDay("2026-12-24")).toBe("24.12.2026");
    expect(membershipAmount(2000)).toBe("20\u00a0TL");
    expect(membershipAmount(2050)).toBe("20,50\u00a0TL");
    expect(membershipAmount(125_000)).toBe("1.250\u00a0TL");
  });
});

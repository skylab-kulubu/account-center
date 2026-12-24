// @vitest-environment node

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/account/membership/route";
import type { Membership } from "@/lib/membership";
import { readMembership } from "@/server/membership/read";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  accessToken: vi.fn(),
  mine: vi.fn(),
  revokeSession: vi.fn(),
  services: {} as Record<string, unknown>,
}));

vi.mock("@/server/auth/services", () => ({ getAuthServices: () => mocks.services }));

const session = { id: "local-session-id", subject: "authenticated-subject", absoluteExpiresAt: new Date("2027-01-01T00:00:00Z") };
const year = { label: "2026–2027", endsOn: "2027-08-31", feeKurus: 2000, paymentNote: "Standa elden" };
const reminded: Membership = { status: "not_member", year, payment: null, reminder: true, past: ["2025–2026"] };
const member: Membership = { status: "member", year, payment: { amountKurus: 2000, receivedOn: "2026-12-24" }, reminder: false, past: [] };

function services(core = true) {
  return {
    sessionAccess: { authenticate: mocks.authenticate },
    sessions: { revokeSession: mocks.revokeSession },
    account: { accessToken: mocks.accessToken },
    coreMembership: core ? { mine: mocks.mine } : null,
  };
}

const ask = () => GET(new NextRequest("https://my.yildizskylab.com/api/account/membership", {
  headers: { cookie: "__Host-sky-account=opaque-browser-handle" },
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.services = services();
  mocks.authenticate.mockResolvedValue({ status: "active", value: { session } });
  mocks.accessToken.mockResolvedValue("token-1");
});

describe("GET /api/account/membership", () => {
  it("answers what the strip says and nothing else of the person", async () => {
    mocks.mine.mockResolvedValue(reminded);
    const response = await ask();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ reminder: { label: "2026–2027", feeKurus: 2000, paymentNote: "Standa elden" } });
  });

  it.each([
    ["a member", member],
    ["a registered person who is in no team", { ...reminded, reminder: false }],
    ["a core that is off, down or has no year", null],
    ["a core that refuses the token", "unauthorized"],
  ])("has no reminder for %s", async (_name, answer) => {
    mocks.mine.mockResolvedValue(answer);
    const response = await ask();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reminder: null });
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it("has no reminder when the token cannot be had, and keeps the session", async () => {
    mocks.accessToken.mockRejectedValue(new Error("reauthenticate"));
    expect(await (await ask()).json()).toEqual({ reminder: null });
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it.each([["missing", 401], ["blocked", 401], ["unavailable", 503]])("asks core nothing for a session that is %s", async (status, expected) => {
    mocks.authenticate.mockResolvedValue({ status });
    expect((await ask()).status).toBe(expected);
    expect(mocks.mine).not.toHaveBeenCalled();
  });

  it("asks core again on every call: a payment recorded meanwhile ends the reminder", async () => {
    mocks.mine.mockResolvedValueOnce(reminded).mockResolvedValueOnce(member);
    expect((await (await ask()).json()).reminder).not.toBeNull();
    expect((await (await ask()).json()).reminder).toBeNull();
  });
});

describe("readMembership", () => {
  const read = () => readMembership(mocks.services as Parameters<typeof readMembership>[0], session);

  it("is null without core, and asks nothing", async () => {
    mocks.services = services(false);
    await expect(read()).resolves.toBeNull();
    expect(mocks.accessToken).not.toHaveBeenCalled();
  });

  it("asks once more with a force-refreshed token when core refuses the bearer", async () => {
    mocks.accessToken.mockResolvedValueOnce("token-1").mockResolvedValueOnce("token-2");
    mocks.mine.mockResolvedValueOnce("unauthorized").mockResolvedValueOnce(member);
    await expect(read()).resolves.toEqual(member);
    expect(mocks.accessToken).toHaveBeenNthCalledWith(2, session, { forceRefresh: true });
    expect(mocks.mine.mock.calls).toEqual([["token-1"], ["token-2"]]);
  });
});

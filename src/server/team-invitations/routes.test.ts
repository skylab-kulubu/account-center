// @vitest-environment node

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/account/invitations/route";
import { POST as answer } from "@/app/api/account/invitations/[id]/[action]/route";
import { POST as declineByKey } from "@/app/api/invitations/decline/route";
import { CoreInvitationError } from "@/server/core/invitations-client";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";
import { spyOnLog } from "@/test/log-capture";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  authenticateMutation: vi.fn(),
  revokeSession: vi.fn(),
  accessToken: vi.fn(),
  consume: vi.fn(),
  list: vi.fn(),
  accept: vi.fn(),
  decline: vi.fn(),
  declineByKey: vi.fn(),
  services: {} as Record<string, unknown>,
}));

vi.mock("@/server/auth/services", () => ({ getAuthServices: () => mocks.services }));

const origin = "https://my.yildizskylab.com";
const id = "0b2f6a51-6c0e-4d6a-9d0c-7f3f1f0a1b2c";
const key = "k".repeat(43);
const session = { id: "local-session-id", subject: "authenticated-subject", absoluteExpiresAt: new Date("2027-01-28T18:00:00Z") };
const invitation = { id, teamName: "WEBLAB", inviterName: "", expiresAt: "2027-01-06T20:59:59Z" };

function buildServices({ core = true } = {}) {
  return {
    config: { appUrl: new URL(origin) },
    sessionAccess: { authenticate: mocks.authenticate, authenticateMutation: mocks.authenticateMutation },
    sessions: { revokeSession: mocks.revokeSession },
    account: { accessToken: mocks.accessToken },
    anonymousRateLimit: { consume: mocks.consume },
    coreInvitations: core
      ? { list: mocks.list, accept: mocks.accept, decline: mocks.decline, declineByKey: mocks.declineByKey }
      : null,
  };
}

function send(action: string, options: { origin?: string } = {}) {
  return answer(
    new NextRequest(`${origin}/api/account/invitations/${id}/${action}`, {
      method: "POST",
      headers: { cookie: "__Host-sky-account=opaque-browser-handle", origin: options.origin ?? origin, "x-csrf-token": "csrf" },
    }),
    { params: Promise.resolve({ id, action }) },
  );
}

function sendKey(body: string, headers: Record<string, string> = {}) {
  return declineByKey(new NextRequest(`${origin}/api/invitations/decline`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers },
    body,
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.services = buildServices();
  mocks.authenticate.mockResolvedValue({ status: "active", value: { session } });
  mocks.authenticateMutation.mockResolvedValue({ status: "active", value: { session } });
  mocks.accessToken.mockResolvedValue("server-held-user-token");
  mocks.consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 60 });
  mocks.list.mockResolvedValue([invitation]);
});

afterEach(() => vi.restoreAllMocks());

describe("GET /api/account/invitations", () => {
  const read = () => GET(new NextRequest(`${origin}/api/account/invitations`, { headers: { cookie: "__Host-sky-account=h" } }));

  it("answers how many wait and nothing about them", async () => {
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ waiting: 1 });
  });

  it("answers none when core serves no invitations, fails or is not configured", async () => {
    mocks.list.mockRejectedValueOnce(new CoreInvitationError("not_found")).mockRejectedValueOnce(new CoreInvitationError("unavailable"));
    await expect((await read()).json()).resolves.toEqual({ waiting: 0 });
    await expect((await read()).json()).resolves.toEqual({ waiting: 0 });
    mocks.accessToken.mockRejectedValueOnce(new AccountReauthenticationRequiredError());
    await expect((await read()).json()).resolves.toEqual({ waiting: 0 });
    mocks.services = buildServices({ core: false });
    await expect((await read()).json()).resolves.toEqual({ waiting: 0 });
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it("asks core nothing without a session", async () => {
    mocks.authenticate.mockResolvedValue({ status: "missing" });
    expect((await read()).status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
  });
});

describe("POST /api/account/invitations/{id}/{action}", () => {
  it("joins with the person's own token, then replaces it so Yetkiler shows the Team", async () => {
    const response = await send("accept");
    expect(response.status).toBe(204);
    expect(mocks.authenticateMutation).toHaveBeenCalledWith("opaque-browser-handle", "csrf", expect.objectContaining({ allowRotation: true }));
    expect(mocks.accept).toHaveBeenCalledExactlyOnceWith("server-held-user-token", id);
    expect(mocks.accessToken).toHaveBeenLastCalledWith(session, { forceRefresh: true });
  });

  it("still says joined when the token cannot be replaced", async () => {
    mocks.accessToken.mockResolvedValueOnce("server-held-user-token").mockRejectedValueOnce(new AccountReauthenticationRequiredError());
    expect((await send("accept")).status).toBe(204);
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it("declines and leaves the token alone", async () => {
    expect((await send("decline")).status).toBe(204);
    expect(mocks.decline).toHaveBeenCalledExactlyOnceWith("server-held-user-token", id);
    expect(mocks.accessToken).toHaveBeenCalledTimes(1);
  });

  it("refuses another origin, a wrong CSRF proof and an unknown action before core", async () => {
    expect((await send("accept", { origin: "https://attacker.invalid" })).status).toBe(403);
    mocks.authenticateMutation.mockResolvedValueOnce({ status: "forbidden" });
    expect((await send("accept")).status).toBe(403);
    expect((await send("cancel")).status).toBe(404);
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it("asks once more with a refreshed token when core refuses the bearer", async () => {
    mocks.decline.mockRejectedValueOnce(new CoreInvitationError("unauthorized"));
    mocks.accessToken.mockResolvedValueOnce("stale").mockResolvedValueOnce("fresh");
    expect((await send("decline")).status).toBe(204);
    expect(mocks.decline).toHaveBeenLastCalledWith("fresh", id);
  });

  it.each([
    ["not_found", 404, "team_invitation_not_found"],
    ["void", 410, "team_invitation_void"],
    ["expired", 410, "team_invitation_expired"],
    ["busy", 409, "team_invitation_busy"],
    ["group_limit", 409, "team_invitation_group_limit"],
    ["team_blocked", 409, "team_invitation_team_blocked"],
    ["unavailable", 503, "team_invitation_core_unavailable"],
    ["contract", 502, "team_invitation_contract"],
  ] as const)("answers core's %s with %i and its code", async (failure, status, code) => {
    mocks.accept.mockRejectedValue(new CoreInvitationError(failure));
    const response = await send("accept");
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ code });
  });

  it("ends the local session when Keycloak no longer knows it", async () => {
    mocks.accessToken.mockRejectedValue(new AccountReauthenticationRequiredError());
    const response = await send("accept");
    expect(response.status).toBe(401);
    expect(mocks.revokeSession).toHaveBeenCalledWith("local-session-id");
    expect(response.headers.get("set-cookie")).toContain("__Host-sky-account=;");
  });
});

describe("POST /api/invitations/decline", () => {
  it("declines with the key and without a session", async () => {
    const response = await sendKey(JSON.stringify({ token: key }));
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.declineByKey).toHaveBeenCalledExactlyOnceWith(key);
    expect(mocks.consume).toHaveBeenCalledWith(expect.anything(), "invitation_decline");
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });

  it("refuses another origin and a body that is not a key", async () => {
    expect((await sendKey(JSON.stringify({ token: key }), { origin: "https://attacker.invalid" })).status).toBe(403);
    for (const body of ["", "null", "{", "{}", JSON.stringify({ token: "short" })]) {
      expect((await sendKey(body)).status).toBe(400);
    }
    expect((await sendKey(JSON.stringify({ token: key, more: "x".repeat(2_000) }))).status).toBe(413);
    expect(mocks.declineByKey).not.toHaveBeenCalled();
  });

  it("counts by client address itself and passes core's limit on", async () => {
    mocks.consume.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 42 });
    const own = await sendKey(JSON.stringify({ token: key }));
    expect([own.status, own.headers.get("retry-after")]).toEqual([429, "42"]);
    expect(mocks.declineByKey).not.toHaveBeenCalled();

    mocks.declineByKey.mockRejectedValueOnce(new CoreInvitationError("busy", 17));
    const cores = await sendKey(JSON.stringify({ token: key }));
    expect([cores.status, cores.headers.get("retry-after")]).toEqual([429, "17"]);
  });

  it("answers 503 when core is off, down or unset, and writes the key to no log or answer", async () => {
    const logs = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    const info = spyOnLog("info");
    mocks.declineByKey.mockRejectedValueOnce(new CoreInvitationError("not_found")).mockRejectedValueOnce(new CoreInvitationError("unavailable"));
    const responses = [await sendKey(JSON.stringify({ token: key })), await sendKey(JSON.stringify({ token: key }))];
    mocks.services = buildServices({ core: false });
    responses.push(await sendKey(JSON.stringify({ token: key })));
    for (const response of responses) {
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(key);
    }
    expect(JSON.stringify([...logs, info].map((spy) => spy.mock.calls))).not.toContain(key);
  });
});

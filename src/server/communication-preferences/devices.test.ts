// @vitest-environment node

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE } from "@/app/api/account/communication-preferences/devices/[id]/route";
import { GET } from "@/app/api/account/communication-preferences/devices/route";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";
import { SkyNotifyInboxHttpClient } from "@/server/skynotify/inbox-client";
import { spyOnLog } from "@/test/log-capture";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), authenticateMutation: vi.fn(), accessToken: vi.fn(), revokeSession: vi.fn(),
  services: {} as Record<string, unknown>,
}));
vi.mock("@/server/auth/services", () => ({ getAuthServices: () => mocks.services }));

const appUrl = new URL("https://account.example.test");
const path = new URL("/api/account/communication-preferences/devices", appUrl);
const base = new URL("https://notify.example.test/api/skynotify");
const endpoint = base.href + "/v1/me/devices";
const session = { id: "session", subject: "member", absoluteExpiresAt: new Date("2030-01-01T00:00:00Z") };
const phone = {
  id: "5a7e0c1e-3c55-4b1e-9a55-0d7c5a2f9b10", app: "skyapp", platform: "ios",
  os_permission: "denied", app_version: "0.2.0",
  created_at: "2026-12-19T09:00:00Z", last_seen_at: "2026-12-19T09:00:01.123456Z",
};
const cookie = "__Host-sky-account=browser-handle";
const transport = vi.fn<typeof fetch>();

function token(name: string, aud = ["account", "core", "skynotify"]) {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud, sub: name })).toString("base64url")}.c2ln`;
}

function list() {
  return GET(new NextRequest(path, { headers: { cookie, authorization: "Bearer ignored" } }));
}

function remove(id = phone.id, origin = appUrl.origin) {
  const request = new NextRequest(path.href + "/" + encodeURIComponent(id), {
    method: "DELETE", headers: { cookie, origin, "x-csrf-token": "session-proof" },
  });
  return DELETE(request, { params: Promise.resolve({ id }) });
}

describe("SkyNotify devices through the Account Center session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    transport.mockReset();
    vi.stubGlobal("fetch", transport);
    mocks.authenticate.mockResolvedValue({ status: "active", value: { session } });
    mocks.authenticateMutation.mockResolvedValue({ status: "active", value: { session, rotatedHandle: "rotated" } });
    mocks.accessToken.mockResolvedValue(token("member"));
    mocks.services = {
      config: { appUrl },
      sessionAccess: { authenticate: mocks.authenticate, authenticateMutation: mocks.authenticateMutation },
      sessions: { revokeSession: mocks.revokeSession },
      account: { accessToken: mocks.accessToken },
      skynotifyDevices: new SkyNotifyInboxHttpClient(base),
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lists only the seven device fields in order without forwarding cookies, bearer or extra fields", async () => {
    const other = { ...phone, id: phone.id.slice(0, -1) + "1", platform: "android", app_version: "", os_permission: "provisional" };
    transport.mockResolvedValueOnce(Response.json({
      items: [{ ...phone, token: "private", user_id: "other" }, other], extra: "private",
    }, { headers: { "set-cookie": "unexpected=yes" } }));
    const response = await list();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(response.json()).resolves.toEqual({ items: [phone, other] });
    expect(mocks.authenticate).toHaveBeenCalledWith("browser-handle");
    expect(transport).toHaveBeenCalledWith(new URL(endpoint), expect.objectContaining({
      method: "GET", redirect: "error", cache: "no-store",
      headers: { accept: "application/json", authorization: `Bearer ${token("member")}` },
    }));
  });

  it("accepts an empty list without Core configured", async () => {
    transport.mockResolvedValueOnce(Response.json({ items: [] }));
    await expect((await list()).json()).resolves.toEqual({ items: [] });
  });

  it("returns 204 even on a repeated removal and carries the rotated local cookie", async () => {
    for (let i = 0; i < 2; i++) {
      transport.mockResolvedValueOnce(new Response(null, { status: 204 }));
      const response = await remove();
      expect(response.status).toBe(204);
      expect(response.headers.get("set-cookie")).toContain("__Host-sky-account=rotated");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    }
    expect(mocks.authenticateMutation).toHaveBeenCalledWith("browser-handle", "session-proof", { allowRotation: true });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenCalledWith(new URL(endpoint + "/" + phone.id), expect.objectContaining({
      method: "DELETE", redirect: "error", cache: "no-store",
      headers: { accept: "application/json", authorization: `Bearer ${token("member")}` },
    }));
  });

  it.each(["../other", "not-a-device", "00000000-0000-0000-0000-000000000000"])("rejects %s before contacting SkyNotify", async (id) => {
    expect((await remove(id)).status).toBe(400);
    expect(mocks.accessToken).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("requires an active session, exact origin and CSRF for removal", async () => {
    expect((await remove(phone.id, "https://other.example.test")).status).toBe(403);
    expect(mocks.authenticateMutation).not.toHaveBeenCalled();
    mocks.authenticateMutation.mockResolvedValueOnce({ status: "forbidden" });
    expect((await remove()).status).toBe(403);
    mocks.authenticateMutation.mockResolvedValueOnce({ status: "missing" });
    expect((await remove()).status).toBe(401);
    mocks.authenticate.mockResolvedValueOnce({ status: "blocked" });
    expect((await list()).headers.get("set-cookie")).toContain("__Host-sky-account=;");
    mocks.authenticate.mockResolvedValueOnce({ status: "unavailable" });
    expect((await list()).status).toBe(503);
    expect(transport).not.toHaveBeenCalled();
  });

  it("keeps the session when SkyNotify is off or missing from the audience", async () => {
    mocks.accessToken.mockResolvedValueOnce(token("old", ["account", "core"]));
    expect((await list()).status).toBe(503);
    mocks.services.skynotifyDevices = null;
    expect((await remove()).status).toBe(503);
    expect(mocks.accessToken).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSession).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("reports an older SkyNotify without this route as unavailable, preserving the rotated handle", async () => {
    transport.mockResolvedValueOnce(new Response("private", { status: 404 }));
    const response = await remove();
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "devices_unavailable", code: "devices_unavailable" });
    expect(response.headers.get("set-cookie")).toContain("__Host-sky-account=rotated");
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it("retries the same removal once with a refreshed bearer", async () => {
    mocks.accessToken.mockResolvedValueOnce(token("stale")).mockResolvedValueOnce(token("fresh"));
    transport.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect((await remove()).status).toBe(204);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenLastCalledWith(new URL(endpoint + "/" + phone.id), expect.objectContaining({
      method: "DELETE", headers: { accept: "application/json", authorization: `Bearer ${token("fresh")}` },
    }));
  });

  it("refreshes a refused bearer once and never sends a token without the SkyNotify audience", async () => {
    transport.mockResolvedValueOnce(new Response(null, { status: 401 }));
    mocks.accessToken.mockResolvedValueOnce(token("stale")).mockResolvedValueOnce(token("old", ["account", "core"]));
    expect((await remove()).status).toBe(503);
    expect(mocks.accessToken).toHaveBeenLastCalledWith(session, { forceRefresh: true });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it("ends the session only on a Keycloak refusal, never on the second SkyNotify 401", async () => {
    transport.mockImplementation(async () => new Response(null, { status: 401 }));
    const refused = await list();
    expect(refused.status).toBe(401);
    expect(refused.headers.get("content-type")).toBe("application/problem+json");
    await expect(refused.json()).resolves.toMatchObject({ code: "devices_reauthentication", instance: path.pathname });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(mocks.revokeSession).not.toHaveBeenCalled();
    mocks.accessToken.mockRejectedValueOnce(new AccountReauthenticationRequiredError());
    const response = await remove();
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toContain("__Host-sky-account=;");
    expect(mocks.revokeSession).toHaveBeenCalledWith(session.id);
  });

  it.each([
    { ...phone, id: "invalid" }, { ...phone, app: "other" }, { ...phone, platform: "desktop" },
    { ...phone, app_version: "x".repeat(65) }, { ...phone, os_permission: "other" },
    { ...phone, last_seen_at: "invalid" }, { ...phone, created_at: null }, null,
  ])("skips unreadable device %# and logs only how many", async (row) => {
    const warnings = spyOnLog("warn");
    transport.mockResolvedValueOnce(Response.json({ items: [row, phone] }));
    const response = await list();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ items: [phone], skipped: 1 });
    expect(warnings).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(warnings.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({ msg: "devices_skipped", skipped: 1, shown: 1 });
    expect(Object.keys(line).sort()).toEqual(["level", "msg", "service", "shown", "skipped", "time"]);
  });

  it.each([
    [403, 403, "devices_forbidden"], [400, 400, "devices_rejected"],
    [503, 503, "devices_unreachable"], [200, 502, "devices_contract"],
  ])("names the failed action when SkyNotify answers %i", async (upstream, status, code) => {
    transport.mockImplementation(async () => Response.json({}, { status: upstream }));
    for (const [send, title] of [[list, "Cihazlar yüklenemedi"], [remove, "Cihaz kaldırılamadı"]] as const) {
      const response = await send();
      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toMatchObject({ code, title });
    }
  });

  it.each([{}, { items: Array(11).fill(phone) }])("rejects malformed list %#", async (body) => {
    transport.mockResolvedValueOnce(Response.json(body));
    expect((await list()).status).toBe(502);
  });

  it("refuses unexpected successful statuses and suppresses upstream error bodies and redirects", async () => {
    transport.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect((await list()).status).toBe(502);
    transport.mockResolvedValueOnce(Response.json({}));
    expect((await remove()).status).toBe(502);
    for (const status of [302, 403, 503]) {
      transport.mockResolvedValueOnce(new Response("private", { status, headers: { location: "https://other.example.test" } }));
      const response = await list();
      expect(response.status).toBe(status === 403 ? 403 : 503);
      expect(response.headers.has("location")).toBe(false);
      expect(await response.text()).not.toContain("private");
    }
  });
});

// @vitest-environment node

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as DELETE_APPLE, POST as POST_APPLE } from "@/app/api/account/skypass/wallet/apple/route";
import { DELETE, POST } from "@/app/api/account/skypass/wallet/google/route";
import { SESSION_COOKIE } from "@/server/auth/http";
import { SudoRequiredError } from "@/server/auth/sudo";
import { CoreSkyPassWalletError } from "@/server/core/skypass-wallet-client";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";

const saveUrl = "https://pay.google.com/gp/v/save/eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJza3lsYWIifQ.c2lnbmF0dXJl";

const passBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const apple = { wallet: "apple" } as const;

const routeMocks = vi.hoisted(() => ({
  authenticateMutation: vi.fn(),
  revokeLocalSession: vi.fn(),
  accessToken: vi.fn(),
  status: vi.fn(),
  googleSaveUrl: vi.fn(),
  revokeGoogle: vi.fn(),
  applePass: vi.fn(),
  revokeApple: vi.fn(),
  requireFreshSudo: vi.fn(),
  clearSudo: vi.fn(),
  identity: vi.fn(),
  services: {} as Record<string, unknown>,
}));

vi.mock("@/server/auth/sudo-methods", () => ({
  resolveSudoMethods: async () => ({ methods: ["password", "passkey"], fallback: null }),
}));

vi.mock("@/server/auth/services", () => ({
  getAuthServices: () => routeMocks.services,
}));

const activeSession = {
  id: "local-session-id",
  subject: "authenticated-subject",
  absoluteExpiresAt: new Date("2026-10-09T20:00:00Z"),
};

function buildServices(options: { coreEnabled?: boolean } = {}) {
  return {
    config: { appUrl: new URL("https://my.yildizskylab.com") },
    sessionAccess: { authenticateMutation: routeMocks.authenticateMutation },
    sessions: { revokeSession: routeMocks.revokeLocalSession },
    account: { accessToken: routeMocks.accessToken },
    sudo: { requireFreshSudo: routeMocks.requireFreshSudo, clearSudo: routeMocks.clearSudo },
    skyAccount: { identity: routeMocks.identity },
    coreSkyPassWallet: options.coreEnabled === false
      ? null
      : {
        status: routeMocks.status,
        googleSaveUrl: routeMocks.googleSaveUrl,
        revokeGoogle: routeMocks.revokeGoogle,
        applePass: routeMocks.applePass,
        revokeApple: routeMocks.revokeApple,
      },
  };
}

function request(method: "POST" | "DELETE", options: { origin?: string | null; csrf?: string; wallet?: "google" | "apple" } = {}) {
  const headers = new Headers({ cookie: "__Host-sky-account=opaque-browser-handle" });
  const origin = options.origin === undefined ? "https://my.yildizskylab.com" : options.origin;
  if (origin) {
    headers.set("origin", origin);
    headers.set("sec-fetch-site", "same-origin");
  }
  headers.set("x-csrf-token", options.csrf ?? "session-bound-csrf");
  return new NextRequest(`https://my.yildizskylab.com/api/account/skypass/wallet/${options.wallet ?? "google"}`, { method, headers });
}

const logged = vi.fn();

describe("SkyPass Wallet BFF routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.services = buildServices();
    routeMocks.authenticateMutation.mockResolvedValue({ status: "active", value: { session: activeSession } });
    routeMocks.revokeLocalSession.mockResolvedValue(true);
    routeMocks.accessToken.mockResolvedValue("server-held-user-token");
    routeMocks.googleSaveUrl.mockResolvedValue(saveUrl);
    routeMocks.revokeGoogle.mockResolvedValue(undefined);
    routeMocks.applePass.mockResolvedValue(passBytes.buffer);
    routeMocks.revokeApple.mockResolvedValue(undefined);
    routeMocks.requireFreshSudo.mockResolvedValue({ method: "passkey", sudoToken: "sudo-token", expiresAt: new Date("2026-10-09T13:05:00Z") });
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation(logged);
    }
    // The JSON log (`@/server/observability/log`) writes to stdout.
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      logged(chunk);
      return true;
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("answers the save link, uncached, to the browser that asked and logs nothing", async () => {
    const response = await POST(request("POST"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ saveUrl });
    expect(routeMocks.googleSaveUrl).toHaveBeenCalledWith("server-held-user-token");
    expect(routeMocks.authenticateMutation).toHaveBeenCalledWith(
      "opaque-browser-handle",
      "session-bound-csrf",
      { allowRotation: true },
    );
    expect(logged).not.toHaveBeenCalled();
  });

  it("asks for Sudo mode before core writes a pass", async () => {
    routeMocks.requireFreshSudo.mockRejectedValue(new SudoRequiredError("missing", null));

    const response = await POST(request("POST"));

    expect(response.status).toBe(428);
    await expect(response.json()).resolves.toEqual({
      error: "sudo_required",
      code: "sudo_required",
      reason: "missing",
      methods: ["password", "passkey"],
      fallback: null,
    });
    expect(routeMocks.requireFreshSudo).toHaveBeenCalledWith(activeSession.id, expect.anything());
    expect(routeMocks.googleSaveUrl).not.toHaveBeenCalled();
  });

  it("writes no pass when the Sudo check itself fails", async () => {
    routeMocks.requireFreshSudo.mockRejectedValue(new Error("sudo storage unavailable"));

    const response = await POST(request("POST"));

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("gp/v/save");
    expect(routeMocks.googleSaveUrl).not.toHaveBeenCalled();
  });

  it("accepts a Microsoft re-authentication proof without a sky-account token (no SPI call here)", async () => {
    routeMocks.requireFreshSudo.mockResolvedValue({ method: "reauth", sudoToken: null, expiresAt: new Date("2026-10-09T13:05:00Z") });

    expect((await POST(request("POST"))).status).toBe(200);
    expect(routeMocks.clearSudo).not.toHaveBeenCalled();
  });

  it("ends the pass with 204 and without Sudo mode", async () => {
    routeMocks.requireFreshSudo.mockRejectedValue(new SudoRequiredError("missing", null));

    const response = await DELETE(request("DELETE"));

    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.revokeGoogle).toHaveBeenCalledWith("server-held-user-token");
  });

  it("refuses a cross-site or origin-less write before authenticating", async () => {
    for (const origin of ["https://attacker.invalid", null]) {
      for (const handler of [POST, DELETE]) {
        const response = await handler(request(handler === POST ? "POST" : "DELETE", { origin }));
        expect(response.status).toBe(403);
      }
    }
    expect(routeMocks.authenticateMutation).not.toHaveBeenCalled();
    expect(routeMocks.googleSaveUrl).not.toHaveBeenCalled();
  });

  it("refuses a write without the session-bound CSRF proof", async () => {
    routeMocks.authenticateMutation.mockResolvedValue({ status: "forbidden" });

    const response = await POST(request("POST", { csrf: "wrong" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: "forbidden" });
    expect(routeMocks.googleSaveUrl).not.toHaveBeenCalled();
  });

  it("reports Google Wallet as off when CORE_API_URL is unset", async () => {
    routeMocks.services = buildServices({ coreEnabled: false });

    const response = await POST(request("POST"));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "skypass_google_wallet_off" });
  });

  it.each([
    [new CoreSkyPassWalletError("off"), 503, "skypass_google_wallet_off", null],
    [new CoreSkyPassWalletError("ended"), 409, "skypass_wallet_pass_ended", null],
    [new CoreSkyPassWalletError("rate_limited", 42), 429, "skypass_wallet_rate_limited", "42"],
    [new CoreSkyPassWalletError("google_unavailable", 30), 502, "skypass_google_wallet_unavailable", "30"],
  ])("maps %s to a problem with its code", async (error, status, code, retryAfter) => {
    routeMocks.googleSaveUrl.mockRejectedValue(error);

    const response = await POST(request("POST"));

    expect(response.status).toBe(status);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(response.headers.get("retry-after")).toBe(retryAfter);
    const body = await response.json();
    expect(body).toMatchObject({ code, status, instance: "/api/account/skypass/wallet/google" });
    if (retryAfter) expect(body.retryAfterSeconds).toBe(Number(retryAfter));
    expect(routeMocks.revokeLocalSession).not.toHaveBeenCalled();
  });

  it("retries once with a refreshed token on a core 401 and keeps the local session if core still refuses", async () => {
    routeMocks.googleSaveUrl.mockRejectedValue(new CoreSkyPassWalletError("unauthorized"));

    const response = await POST(request("POST"));

    expect(response.status).toBe(401);
    expect(routeMocks.accessToken).toHaveBeenNthCalledWith(2, activeSession, { forceRefresh: true });
    expect(routeMocks.googleSaveUrl).toHaveBeenCalledTimes(2);
    expect(routeMocks.revokeLocalSession).not.toHaveBeenCalled();
    expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("ends the local session when the Keycloak token cannot be refreshed", async () => {
    routeMocks.accessToken.mockRejectedValue(new AccountReauthenticationRequiredError());

    const response = await DELETE(request("DELETE"));

    expect(response.status).toBe(401);
    expect(routeMocks.revokeLocalSession).toHaveBeenCalledWith(activeSession.id);
    expect(response.cookies.get(SESSION_COOKIE)?.value).toBe("");
    expect(routeMocks.revokeGoogle).not.toHaveBeenCalled();
  });

  it("carries a rotated session handle on success and failure", async () => {
    routeMocks.authenticateMutation.mockResolvedValue({
      status: "active",
      value: { session: activeSession, rotatedHandle: "rotated-handle" },
    });

    expect((await POST(request("POST"))).cookies.get(SESSION_COOKIE)?.value).toBe("rotated-handle");
    routeMocks.revokeGoogle.mockRejectedValue(new CoreSkyPassWalletError("unavailable"));
    const failed = await DELETE(request("DELETE"));
    expect(failed.status).toBe(503);
    await expect(failed.json()).resolves.toMatchObject({ title: "Pas kaldırılamadı" });
    expect(failed.cookies.get(SESSION_COOKIE)?.value).toBe("rotated-handle");
  });

  it("answers the Apple pass with its own type, uncached, and logs nothing", async () => {
    const response = await POST_APPLE(request("POST", apple));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/vnd.apple.pkpass");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(passBytes);
    expect(routeMocks.applePass).toHaveBeenCalledWith("server-held-user-token");
    expect(logged).not.toHaveBeenCalled();
  });

  it("asks for Sudo mode before core makes an Apple pass, and not to end one", async () => {
    routeMocks.requireFreshSudo.mockRejectedValue(new SudoRequiredError("missing", null));

    expect((await POST_APPLE(request("POST", apple))).status).toBe(428);
    expect(routeMocks.applePass).not.toHaveBeenCalled();

    const ended = await DELETE_APPLE(request("DELETE", apple));
    expect(ended.status).toBe(204);
    expect(routeMocks.revokeApple).toHaveBeenCalledWith("server-held-user-token");
  });

  it("refuses a cross-site Apple write before authenticating", async () => {
    for (const handler of [POST_APPLE, DELETE_APPLE]) {
      const response = await handler(request(handler === POST_APPLE ? "POST" : "DELETE", { ...apple, origin: "https://attacker.invalid" }));
      expect(response.status).toBe(403);
    }
    expect(routeMocks.authenticateMutation).not.toHaveBeenCalled();
  });

  it.each([
    [new CoreSkyPassWalletError("off"), 503, { code: "skypass_apple_wallet_off", title: "Apple Cüzdan kullanılamıyor" }],
    [new CoreSkyPassWalletError("revoked"), 410, { code: "skypass_apple_pass_revoked", title: "Kart iptal edilmiş" }],
    [new CoreSkyPassWalletError("not_found"), 404, { detail: "Hesabın silinmeyi bekliyor." }],
    [new CoreSkyPassWalletError("ended"), 409, { code: "skypass_wallet_pass_ended", title: "Apple Cüzdan kartı alınamadı" }],
    [new CoreSkyPassWalletError("rate_limited", 42), 429, { code: "skypass_wallet_rate_limited", retryAfterSeconds: 42 }],
    [new CoreSkyPassWalletError("unavailable"), 503, { title: "Apple Cüzdan kartı alınamadı" }],
  ])("explains %s for Apple Wallet", async (error, status, body) => {
    routeMocks.applePass.mockRejectedValue(error);

    const response = await POST_APPLE(request("POST", apple));

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ ...body, instance: "/api/account/skypass/wallet/apple" });
    expect(routeMocks.revokeLocalSession).not.toHaveBeenCalled();
  });

  it("reports Apple Wallet as off when CORE_API_URL is unset and names a failed end", async () => {
    routeMocks.revokeApple.mockRejectedValue(new CoreSkyPassWalletError("unavailable"));
    await expect((await DELETE_APPLE(request("DELETE", apple))).json()).resolves.toMatchObject({ title: "Kart iptal edilemedi" });

    const revokeOff = { status: 503, code: "skypass_apple_wallet_off", title: "Kart iptal edilemedi", detail: "Apple Cüzdan şu anda kapalı." };
    routeMocks.revokeApple.mockRejectedValue(new CoreSkyPassWalletError("off"));
    await expect((await DELETE_APPLE(request("DELETE", apple))).json()).resolves.toMatchObject(revokeOff);

    routeMocks.services = buildServices({ coreEnabled: false });
    await expect((await DELETE_APPLE(request("DELETE", apple))).json()).resolves.toMatchObject(revokeOff);
    await expect((await POST_APPLE(request("POST", apple))).json()).resolves.toMatchObject({ code: "skypass_apple_wallet_off" });
  });
});

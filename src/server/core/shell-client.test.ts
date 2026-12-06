// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreShellHttpClient } from "@/server/core/shell-client";

const baseUrl = new URL("https://api.yildizskylab.com");
const accessToken = "server-held-user-token";
const mail = { id: "mail", name: "Mail", description: "Kulüp e-postası", icon: "mail", url: "https://mail.yildizskylab.com" };

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

afterEach(() => vi.unstubAllGlobals());

describe("Core shell HTTP client", () => {
  it("requires a canonical credential-free HTTPS core origin", () => {
    for (const invalid of ["http://api.yildizskylab.com", "https://u:p@api.yildizskylab.com", "https://api.yildizskylab.com/v1"]) {
      expect(() => new CoreShellHttpClient(new URL(invalid))).toThrow(/Core API URL/);
    }
  });

  it("asks GET /v1/users/me/shell with the session bearer and a two-second limit", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ apps: [mail], profilePicture: null }, 200, { "cache-control": "private, max-age=60" }));
    vi.stubGlobal("fetch", fetch);
    const timeout = vi.spyOn(AbortSignal, "timeout");

    await expect(new CoreShellHttpClient(baseUrl).apps(accessToken)).resolves.toEqual([mail]);
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://api.yildizskylab.com/v1/users/me/shell"),
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { accept: "application/json", authorization: "Bearer server-held-user-token" },
      }),
    );
    expect(timeout).toHaveBeenCalledWith(2_000);
  });

  it("tells a 401 apart, so the caller can refresh the token once", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ code: "server.unauthorized" }, 401)));
    await expect(new CoreShellHttpClient(baseUrl).apps(accessToken)).resolves.toBe("unauthorized");
  });

  it.each([403, 404, 500, 503])("answers null for core's %s", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ code: "x" }, status)));
    await expect(new CoreShellHttpClient(baseUrl).apps(accessToken)).resolves.toBeNull();
  });

  it("answers null when core does not answer in time or at all", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError")));
    await expect(new CoreShellHttpClient(baseUrl).apps(accessToken)).resolves.toBeNull();
  });

  it.each([
    ["not JSON", new Response("{", { status: 200, headers: { "content-type": "application/json" } })],
    ["another type", new Response(JSON.stringify({ apps: [mail] }), { status: 200, headers: { "content-type": "text/html" } })],
    ["no apps list", json({ profilePicture: null })],
    ["a body past 16 KiB", json({ apps: [mail], pad: "x".repeat(17 * 1_024) })],
    ["a declared length past 16 KiB", json({ apps: [mail] }, 200, { "content-length": String(17 * 1_024) })],
    ["another 2xx", json({ apps: [mail] }, 202)],
  ])("answers null for %s", async (_name, response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(new CoreShellHttpClient(baseUrl).apps(accessToken)).resolves.toBeNull();
  });

  it("answers null without asking for a token that cannot be a bearer", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(new CoreShellHttpClient(baseUrl).apps("bad token\n")).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

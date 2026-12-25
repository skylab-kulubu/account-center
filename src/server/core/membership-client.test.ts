// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreMembershipHttpClient } from "@/server/core/membership-client";

const baseUrl = new URL("https://api.yildizskylab.com");
const accessToken = "server-held-user-token";
const answer = {
  status: "not_member",
  year: { label: "2026–2027", startsOn: "2026-09-01", endsOn: "2027-08-31", feeKurus: 2000 },
  reminder: true,
  past: [],
};

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

afterEach(() => vi.unstubAllGlobals());

describe("Core membership HTTP client", () => {
  it("requires a canonical credential-free HTTPS core origin", () => {
    for (const invalid of ["http://api.yildizskylab.com", "https://u:p@api.yildizskylab.com", "https://api.yildizskylab.com/v1"]) {
      expect(() => new CoreMembershipHttpClient(new URL(invalid))).toThrow(/Core API URL/);
    }
  });

  it("asks GET /v1/users/me/membership with the session bearer and a three-second limit", async () => {
    const fetch = vi.fn().mockResolvedValue(json(answer));
    vi.stubGlobal("fetch", fetch);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await expect(new CoreMembershipHttpClient(baseUrl).mine(accessToken)).resolves.toMatchObject({ status: "not_member", reminder: true });
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://api.yildizskylab.com/v1/users/me/membership"),
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { accept: "application/json", authorization: "Bearer server-held-user-token" },
      }),
    );
    expect(timeout).toHaveBeenCalledWith(3_000);
  });

  it("tells a 401 apart, so the caller can refresh the token once", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ code: "server.unauthorized" }, 401)));
    await expect(new CoreMembershipHttpClient(baseUrl).mine(accessToken)).resolves.toBe("unauthorized");
  });

  it.each([[403, null], [404, null], [429, "unavailable"], [500, "unavailable"], [503, "unavailable"]])("answers core's %s with %s", async (status, expected) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(answer, status)));
    await expect(new CoreMembershipHttpClient(baseUrl).mine(accessToken)).resolves.toBe(expected);
  });

  it("says so when core does not answer in time or at all", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError")));
    await expect(new CoreMembershipHttpClient(baseUrl).mine(accessToken)).resolves.toBe("unavailable");
  });

  it.each([
    ["another type", new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "text/html" } })],
    ["another body", json({ status: "member" })],
    ["a body past 16 KiB", json({ ...answer, pad: "x".repeat(17 * 1_024) })],
    ["another 2xx", json(answer, 202)],
  ])("answers null for %s", async (_name, response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(new CoreMembershipHttpClient(baseUrl).mine(accessToken)).resolves.toBeNull();
  });

  it("takes a body that was cut off as no answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{", { status: 200, headers: { "content-type": "application/json" } })));
    await expect(new CoreMembershipHttpClient(baseUrl).mine(accessToken)).resolves.toBe("unavailable");
  });

  it("answers null without asking for a token that cannot be a bearer", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(new CoreMembershipHttpClient(baseUrl).mine("bad token\n")).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

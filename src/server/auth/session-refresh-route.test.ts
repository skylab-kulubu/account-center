import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/session/refresh/route";
import { SESSION_COOKIE } from "@/server/auth/http";

const routeMocks = vi.hoisted(() => ({ authenticateMutation: vi.fn() }));

vi.mock("@/server/auth/services", () => ({
  getAuthServices: () => ({
    config: { appUrl: new URL("https://my.yildizskylab.com") },
    sessionAccess: { authenticateMutation: routeMocks.authenticateMutation },
  }),
}));

function request(origin = "https://my.yildizskylab.com") {
  return new NextRequest("https://my.yildizskylab.com/api/auth/session/refresh", {
    method: "POST",
    headers: { origin, "x-csrf-token": "proof", cookie: `${SESSION_COOKIE}=${"h".repeat(43)}` },
  });
}

describe("session refresh route", () => {
  beforeEach(() => vi.clearAllMocks());

  it("refuses another origin before the session is read", async () => {
    const response = await POST(request("https://baska.example"));
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(response.json()).resolves.toMatchObject({ status: 403, code: "session_origin_forbidden" });
    expect(routeMocks.authenticateMutation).not.toHaveBeenCalled();
  });

  it.each([
    ["forbidden", 403, "session_csrf_forbidden"],
    ["missing", 401, "session_missing"],
  ])("names a %s session and leaves the cookie alone", async (status, expected, code) => {
    routeMocks.authenticateMutation.mockResolvedValue({ status });
    const response = await POST(request());
    expect(response.status).toBe(expected);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(response.json()).resolves.toMatchObject({ status: expected, code });
  });

  it("drops the cookie of a session the access gate ended", async () => {
    routeMocks.authenticateMutation.mockResolvedValue({ status: "blocked" });
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=;`);
    await expect(response.json()).resolves.toMatchObject({ status: 401, code: "session_refresh_failed" });
  });

  it("keeps the cookie while the access gate cannot answer", async () => {
    routeMocks.authenticateMutation.mockResolvedValue({ status: "unavailable" });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("3");
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(response.json()).resolves.toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable" });
  });

  it("answers a refreshed session with an empty 204", async () => {
    routeMocks.authenticateMutation.mockResolvedValue({
      status: "active",
      value: { session: { absoluteExpiresAt: new Date(Date.now() + 60_000) }, rotatedHandle: "r".repeat(43) },
    });
    const response = await POST(request());
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=${"r".repeat(43)}`);
  });
});

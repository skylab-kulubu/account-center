// @vitest-environment node

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/account/access-requests/route";
import { DELETE } from "@/app/api/account/access-requests/[id]/route";
import { CoreAccessRequestError } from "@/server/core/access-requests-client";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  authenticateMutation: vi.fn(),
  revokeSession: vi.fn(),
  accessToken: vi.fn(),
  targets: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  cancel: vi.fn(),
  services: {} as Record<string, unknown>,
}));

vi.mock("@/server/auth/services", () => ({ getAuthServices: () => mocks.services }));

const origin = "https://my.yildizskylab.com";
const route = `${origin}/api/account/access-requests`;
const id = "0b2f6a51-6c0e-4d6a-9d0c-7f3f1f0a1b2c";
const session = { id: "local-session-id", subject: "authenticated-subject", absoluteExpiresAt: new Date("2027-01-28T18:00:00Z") };

function buildServices({ core = true } = {}) {
  return {
    config: { appUrl: new URL(origin) },
    sessionAccess: { authenticate: mocks.authenticate, authenticateMutation: mocks.authenticateMutation },
    sessions: { revokeSession: mocks.revokeSession, csrfToken: () => "csrf-proof" },
    account: { accessToken: mocks.accessToken },
    coreAccessRequests: core ? { targets: mocks.targets, list: mocks.list, create: mocks.create, cancel: mocks.cancel } : null,
  };
}

const cookie = "__Host-sky-account=opaque-browser-handle";
const read = () => GET(new NextRequest(route, { headers: { cookie } }));
const ask = (body: string, from = origin) => POST(new NextRequest(route, {
  method: "POST",
  headers: { cookie, origin: from, "x-csrf-token": "csrf-proof", "content-type": "application/json" },
  body,
}));
const takeBack = () => DELETE(
  new NextRequest(`${route}/${id}`, { method: "DELETE", headers: { cookie, origin, "x-csrf-token": "csrf-proof" } }),
  { params: Promise.resolve({ id }) },
);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.services = buildServices();
  mocks.authenticate.mockResolvedValue({ status: "active", value: { session } });
  mocks.authenticateMutation.mockResolvedValue({ status: "active", value: { session } });
  mocks.accessToken.mockResolvedValue("server-held-user-token");
  mocks.targets.mockResolvedValue(["targets"]);
  mocks.list.mockResolvedValue(["requests"]);
});

afterEach(() => vi.restoreAllMocks());

describe("GET /api/account/access-requests", () => {
  it("answers the Teams, the person's requests and the CSRF proof", async () => {
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      targets: ["targets"],
      requests: ["requests"],
      person: expect.stringMatching(/^[\w-]{43}$/),
      csrfToken: "csrf-proof",
    });
  });

  it("names the person the same in every session, and nobody else so", async () => {
    const personOf = async (id: string, subject: string) => {
      mocks.authenticate.mockResolvedValue({ status: "active", value: { session: { ...session, id, subject } } });
      return ((await (await read()).json()) as { person: string }).person;
    };
    const person = await personOf("first", "ada");
    expect(await personOf("second", "ada")).toBe(person);
    expect(await personOf("third", "deniz")).not.toBe(person);
    expect(person).not.toContain("ada");
  });

  it("answers 404 while core serves none or is not configured", async () => {
    mocks.targets.mockRejectedValue(new CoreAccessRequestError("not_found"));
    expect((await read()).status).toBe(404);
    mocks.services = buildServices({ core: false });
    expect((await read()).status).toBe(404);
  });

  it("asks once more with a refreshed token when core refuses the bearer", async () => {
    mocks.list.mockRejectedValueOnce(new CoreAccessRequestError("unauthorized"));
    mocks.accessToken.mockResolvedValueOnce("stale").mockResolvedValueOnce("fresh");
    expect((await read()).status).toBe(200);
    expect(mocks.accessToken).toHaveBeenLastCalledWith(session, { forceRefresh: true });
    expect(mocks.targets).toHaveBeenLastCalledWith("fresh");
  });

  it("asks core nothing without a session", async () => {
    mocks.authenticate.mockResolvedValue({ status: "missing" });
    expect((await read()).status).toBe(401);
    expect(mocks.targets).not.toHaveBeenCalled();
  });
});

describe("changing access requests", () => {
  it("asks for the Team with a trimmed justification", async () => {
    expect((await ask(JSON.stringify({ groupId: id, justification: " Merhaba \n" }))).status).toBe(204);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith("server-held-user-token", id, "Merhaba");
    expect((await ask(JSON.stringify({ groupId: id }))).status).toBe(204);
    expect(mocks.create).toHaveBeenLastCalledWith("server-held-user-token", id, "");
  });

  it("takes a request back", async () => {
    expect((await takeBack()).status).toBe(204);
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith("server-held-user-token", id);
  });

  it("refuses another origin, a wrong CSRF proof and a malformed body before core", async () => {
    const good = JSON.stringify({ groupId: id });
    expect((await ask(good, "https://attacker.invalid")).status).toBe(403);
    mocks.authenticateMutation.mockResolvedValueOnce({ status: "forbidden" });
    expect((await ask(good)).status).toBe(403);
    for (const body of ["", "{", "null", "{}", JSON.stringify({ groupId: id, justification: 1 })]) {
      expect((await ask(body)).status).toBe(400);
    }
    expect((await ask(JSON.stringify({ groupId: id, more: "x".repeat(9_000) }))).status).toBe(413);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("counts the justification in characters as core does", async () => {
    expect((await ask(JSON.stringify({ groupId: id, justification: "😀".repeat(500) }))).status).toBe(204);
    const long = await ask(JSON.stringify({ groupId: id, justification: "a".repeat(501) }));
    expect(long.status).toBe(400);
    await expect(long.json()).resolves.toMatchObject({ code: "access_request_justification" });
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["target", 400, "access_request_target", "Bu ekibe talep gönderilemiyor."],
    ["member", 409, "access_request_member", "Zaten bu ekiptesin."],
    ["open", 409, "access_request_open", "Bu ekibe gönderdiğin talep bekliyor."],
    ["cooldown", 429, "access_request_cooldown", "Bu ekibe 30 gün içinde yeniden talep gönderemezsin."],
    ["limit", 429, "access_request_limit", "Bekleyen 3 talebin var. Yenisi için birini geri çek."],
    ["rate", 429, "access_request_rate", "Son 24 saatte 5 talep gönderdin. Yarın yeniden dene."],
    ["unavailable", 503, "access_request_core_unavailable", "Biraz sonra yeniden dene."],
  ] as const)("answers core's %s with %i, its code and its sentence", async (failure, status, code, detail) => {
    mocks.create.mockRejectedValue(new CoreAccessRequestError(failure));
    const response = await ask(JSON.stringify({ groupId: id }));
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ code, title: "Talep gönderilemedi", detail });
  });

  it("carries a rotated handle and ends the local session when Keycloak no longer knows it", async () => {
    mocks.authenticateMutation.mockResolvedValue({ status: "active", value: { session, rotatedHandle: "next-handle" } });
    expect((await takeBack()).headers.get("set-cookie")).toContain("next-handle");

    mocks.accessToken.mockRejectedValue(new AccountReauthenticationRequiredError());
    const response = await takeBack();
    expect(response.status).toBe(401);
    expect(mocks.revokeSession).toHaveBeenCalledWith("local-session-id");
    expect(response.headers.get("set-cookie")).toContain("__Host-sky-account=;");
  });
});

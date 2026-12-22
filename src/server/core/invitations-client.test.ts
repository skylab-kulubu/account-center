// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreInvitationError, CoreInvitationsHttpClient, parseInvitationList } from "@/server/core/invitations-client";

const baseUrl = new URL("https://api.yildizskylab.com");
const accessToken = "server-held-user-token";
const id = "0b2f6a51-6c0e-4d6a-9d0c-7f3f1f0a1b2c";
const key = "k".repeat(43);
const item = {
  id,
  teamName: "WEBLAB",
  inviterName: "Ada Lovelace",
  createdAt: "2026-12-23T09:00:00Z",
  expiresAt: "2027-01-06T20:59:59Z",
};

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function problem(status: number, code?: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ type: "about:blank", title: "x", status, ...(code ? { code } : {}) }), {
    status,
    headers: { "content-type": "application/problem+json", ...headers },
  });
}

function stub(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(CoreInvitationError);
  return error as CoreInvitationError;
}

afterEach(() => vi.unstubAllGlobals());

describe("Core invitations HTTP client", () => {
  const client = new CoreInvitationsHttpClient(baseUrl);

  it("requires a canonical credential-free HTTPS core origin", () => {
    for (const invalid of ["http://api.yildizskylab.com", "https://u:p@api.yildizskylab.com", "https://api.yildizskylab.com/v1"]) {
      expect(() => new CoreInvitationsHttpClient(new URL(invalid))).toThrow(/Core API URL/);
    }
  });

  it("reads the waiting invitations with the session bearer", async () => {
    const fetch = stub(json([item, { ...item, inviterName: "", later: true }]));

    await expect(client.list(accessToken)).resolves.toEqual([
      { id, teamName: "WEBLAB", inviterName: "Ada Lovelace", expiresAt: item.expiresAt },
      { id, teamName: "WEBLAB", inviterName: "", expiresAt: item.expiresAt },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://api.yildizskylab.com/v1/users/me/invitations"),
      expect.objectContaining({
        method: "GET",
        body: null,
        cache: "no-store",
        redirect: "error",
        headers: { accept: "application/json", authorization: "Bearer server-held-user-token" },
      }),
    );
  });

  it("refuses a list it does not recognise", () => {
    expect(parseInvitationList([])).toEqual([]);
    for (const value of [null, {}, { items: [] }, [null], [{ ...item, id: "../x" }], [{ ...item, teamName: "" }], [{ ...item, inviterName: null }], [{ ...item, expiresAt: "soon" }]]) {
      expect(() => parseInvitationList(value)).toThrow(CoreInvitationError);
    }
  });

  it("joins and declines one invitation, waiting for a join as long as core works on it", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetch = stub(json({ id, status: "accepted", groupId: "g", teamName: "" }), new Response(null, { status: 204 }));

    await expect(client.accept(accessToken, id)).resolves.toBeUndefined();
    await expect(client.decline(accessToken, id)).resolves.toBeUndefined();

    expect(fetch.mock.calls.map(([url, init]) => [String(url), init.method, init.body])).toEqual([
      [`https://api.yildizskylab.com/v1/users/me/invitations/${id}/accept`, "POST", null],
      [`https://api.yildizskylab.com/v1/users/me/invitations/${id}/decline`, "POST", null],
    ]);
    expect(timeout.mock.calls[0]![0]).toBeGreaterThan(30_000);
    timeout.mockRestore();
  });

  it("declines with the mail's key in the body alone, without a bearer", async () => {
    const fetch = stub(new Response(null, { status: 204 }));

    await expect(client.declineByKey(key)).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledWith(
      new URL("https://api.yildizskylab.com/v1/invitations/decline"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ token: key }),
        headers: { accept: "application/json", "content-type": "application/json" },
      }),
    );
  });

  it("sends nothing for an id, a key or a token out of shape", async () => {
    const fetch = stub();
    expect((await failureOf(client.accept(accessToken, "../../me"))).failure).toBe("invalid_input");
    expect((await failureOf(client.declineByKey("short"))).failure).toBe("invalid_input");
    expect((await failureOf(client.list("two words"))).failure).toBe("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [problem(401), "unauthorized"],
    [problem(403), "forbidden"],
    [problem(404), "not_found"],
    [problem(410, "invitation_expired"), "expired"],
    [problem(410, "invitation_void"), "void"],
    [problem(410), "void"],
    [problem(409), "busy"],
    [problem(409, "group_limit"), "group_limit"],
    [problem(409, "team_code_not_unique"), "team_blocked"],
    [problem(409, "group_tree_mismatch"), "team_blocked"],
    [problem(429, "rate_limited"), "busy"],
    [problem(503, "invitation_unavailable"), "unavailable"],
    [problem(400), "contract"],
    [new Response(null, { status: 202 }), "contract"],
    [json({ status: "pending" }), "contract"],
  ] as const)("reads %# as %s", async (response, failure) => {
    stub(response);
    expect((await failureOf(client.accept(accessToken, id))).failure).toBe(failure);
  });

  it("keeps core's Retry-After and never names the key in an error", async () => {
    stub(problem(429, "rate_limited", { "retry-after": "17" }));
    const error = await failureOf(client.declineByKey(key));
    expect(error.retryAfterSeconds).toBe(17);
    expect(`${error.message}${error.stack}`).not.toContain(key);

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error(key)));
    const down = await failureOf(client.declineByKey(key));
    expect(down.failure).toBe("unavailable");
    expect(`${down.message}${down.stack}`).not.toContain(key);
  });
});

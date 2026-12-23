// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreAccessRequestError, CoreAccessRequestsHttpClient, parseRequests, parseTargets } from "@/server/core/access-requests-client";

const accessToken = "server-held-user-token";
const id = "0b2f6a51-6c0e-4d6a-9d0c-7f3f1f0a1b2c";
const target = { id, code: "WEBLAB", path: "/UYELER/ARGE/WEBLAB", displayName: { tr: "Web Geliştirme" }, state: "requestable" };
const mine = {
  id,
  groupId: id,
  teamName: "WEBLAB · Web Geliştirme",
  justification: "React yazıyorum.",
  status: "pending",
  createdAt: "2026-12-23T09:00:00Z",
  expiresAt: "2027-01-06T23:59:59+03:00",
};

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const problem = (status: number, code?: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ type: "about:blank", title: "x", status, code }), {
    status,
    headers: { "content-type": "application/problem+json", ...headers },
  });

function stub(response: Response) {
  const fetch = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(CoreAccessRequestError);
  return error as CoreAccessRequestError;
}

afterEach(() => vi.unstubAllGlobals());

describe("Core access requests HTTP client", () => {
  const client = new CoreAccessRequestsHttpClient(new URL("https://api.yildizskylab.com"));

  it("requires a canonical credential-free HTTPS core origin", () => {
    for (const invalid of ["http://api.yildizskylab.com", "https://u:p@api.yildizskylab.com", "https://api.yildizskylab.com/v1"]) {
      expect(() => new CoreAccessRequestsHttpClient(new URL(invalid))).toThrow(/Core API URL/);
    }
  });

  it("reads the Teams and the person's requests with the session bearer", async () => {
    const fetch = stub(json([target]));
    await expect(client.targets(accessToken)).resolves.toEqual([
      { groupId: id, name: "WEBLAB · Web Geliştirme", depth: 0, state: "requestable", requestableFrom: null },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://api.yildizskylab.com/v1/access-requests/targets"),
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
      }),
    );

    stub(json([mine]));
    await expect(client.list(accessToken)).resolves.toEqual([{
      id, teamName: mine.teamName, justification: mine.justification, status: "pending", createdAt: mine.createdAt, expiresAt: mine.expiresAt,
    }]);
  });

  it("puts each Team before its own Sub-teams and counts only the listed ones above it", () => {
    const at = (path: string) => ({ ...target, code: path.split("/").at(-1), path, displayName: { tr: "" } });
    // Core's text order: "-" sorts before "/"
    const parsed = parseTargets(["/UYELER/A", "/UYELER/A-C", "/UYELER/A/B", "/UYELER/A/B/D", "/UYELER/GIZLI/E"].map(at));
    expect(parsed.map(({ name, depth }) => [name, depth])).toEqual([["A", 0], ["B", 1], ["D", 2], ["A-C", 0], ["E", 0]]);
  });

  it("names a Team by its code alone when it has no other name", () => {
    expect(parseTargets([{ ...target, displayName: { tr: "WEBLAB" } }])[0]!.name).toBe("WEBLAB");
  });

  it("refuses a list outside the contract", () => {
    for (const change of [{ id: "x" }, { code: "" }, { path: "WEBLAB" }, { state: "blocked" }, { requestableFrom: "soon" }]) {
      expect(() => parseTargets([{ ...target, ...change }])).toThrow(CoreAccessRequestError);
    }
    for (const change of [{ id: 1 }, { teamName: "" }, { status: "waiting" }, { createdAt: null }, { expiresAt: "never" }]) {
      expect(() => parseRequests([{ ...mine, ...change }])).toThrow(CoreAccessRequestError);
    }
    expect(() => parseTargets({})).toThrow(CoreAccessRequestError);
    expect(() => parseRequests(undefined)).toThrow(CoreAccessRequestError);
  });

  it("sends the Team, and the justification only when there is one", async () => {
    let fetch = stub(json(mine, 201));
    await client.create(accessToken, id, "Merhaba");
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "POST", body: JSON.stringify({ groupId: id, justification: "Merhaba" }) });
    fetch = stub(json(mine, 201));
    await client.create(accessToken, id, "");
    expect(fetch.mock.calls[0]![1].body).toBe(JSON.stringify({ groupId: id }));
  });

  it("takes a request back by its id, and asks core nothing for anything else", async () => {
    const fetch = stub(new Response(null, { status: 204 }));
    await client.cancel(accessToken, id);
    expect(String(fetch.mock.calls[0]![0])).toBe(`https://api.yildizskylab.com/v1/users/me/access-requests/${id}`);
    expect(fetch.mock.calls[0]![1].method).toBe("DELETE");

    expect((await failureOf(client.cancel(accessToken, "../me"))).failure).toBe("invalid_input");
    expect((await failureOf(client.create(accessToken, "WEBLAB", ""))).failure).toBe("invalid_input");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, "access_request_target", "target"],
    [400, "access_request_justification", "justification"],
    [409, "access_request_member", "member"],
    [409, "access_request_open", "open"],
    [409, "access_request_closed", "closed"],
    [429, "access_request_limit", "limit"],
    [429, "access_request_rate", "rate"],
    [429, "access_request_cooldown", "cooldown"],
    [429, "rate_limited", "unavailable"],
    [409, "toString", "contract"],
    [401, undefined, "unauthorized"],
    [403, "person_token_required", "forbidden"],
    [404, undefined, "not_found"],
    [503, "access_request_unavailable", "unavailable"],
  ])("reads core's %i %s as %s", async (status, code, failure) => {
    stub(problem(status, code));
    expect((await failureOf(client.create(accessToken, id, ""))).failure).toBe(failure);
  });

  it("keeps core's Retry-After, and fails closed on no answer and on another 2xx", async () => {
    stub(problem(503, "access_request_unavailable", { "retry-after": "5" }));
    expect((await failureOf(client.list(accessToken))).retryAfterSeconds).toBe(5);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect((await failureOf(client.list(accessToken))).failure).toBe("unavailable");
    stub(json(mine, 200));
    expect((await failureOf(client.create(accessToken, id, ""))).failure).toBe("contract");
  });
});

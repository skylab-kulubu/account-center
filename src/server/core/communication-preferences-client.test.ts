// @vitest-environment node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CoreCommunicationPreferencesError,
  CoreCommunicationPreferencesHttpClient,
  parseCoreScreen,
} from "@/server/core/communication-preferences-client";
import { spyOnLog } from "@/test/log-capture";

const baseUrl = new URL("https://api.yildizskylab.com");
const accessToken = "server-held-user-token";
const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), "tests/fixtures/core-communication-preferences.json"), "utf8"),
) as Record<string, unknown>;
const weblab = "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d01";
const airlab = "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d04";

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

function problem(status: number, code?: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ type: "about:blank", title: "x", status, ...(code ? { code } : {}) }), {
    status,
    headers: { "content-type": "application/problem+json", ...headers },
  });
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(CoreCommunicationPreferencesError);
  return error as CoreCommunicationPreferencesError;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const on = { explicit: null, enabled: true, origin: "default", effective: true };
const off = { explicit: false, enabled: false, origin: "explicit", effective: false };
const muted = { ...on, effective: false };
const events = { updates: { push: muted }, reminders: { push: off }, messages: { push: muted, email: on } };
const partial = {
  channels: ["email"], partial: true, master: { push: off }, events,
  club: { duyuru: {}, haber: {} }, teams: [], following: [], followable: [],
};
const full = { ...fixture, master: { email: on, push: off }, events };
const pushOff = { category: "all", channel: "push", enabled: false } as const;

describe("Event notification preferences", () => {
  const client = new CoreCommunicationPreferencesHttpClient(baseUrl);

  it("keeps push and organizers' e-mail on when News e-mail is off, on GET and News PUT", async () => {
    const body = {
      ...fixture, master: { email: off, push: on },
      events: { updates: { push: on }, reminders: { push: off }, messages: { email: on, push: on } },
    };
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => json(body)));
    const expected = { master: off, eventPreferences: { pushMaster: on, ...body.events } };
    expect(await client.read(accessToken)).toMatchObject(expected);
    expect(await client.update(accessToken, [{ category: "all", enabled: false }])).toMatchObject(expected);
  });

  it("keeps the previous News switches and teams when only the Event switches were read", async () => {
    const fetch = vi.fn().mockResolvedValue(json(partial));
    vi.stubGlobal("fetch", fetch);
    const items = [
      pushOff,
      { category: "event:messages", channel: "email", enabled: null },
      { category: "event:messages", channel: "push", enabled: true },
      { category: "event:updates", channel: "push", enabled: null },
      { category: "event:reminders", channel: "push", enabled: false },
    ] as const;
    const result = await client.updateEvents(accessToken, items);
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ items });
    expect(result).toMatchObject({ partial: true, eventPreferences: { pushMaster: off, ...events } });
    const previous = parseCoreScreen(fixture);
    expect({ ...previous, ...result }).toMatchObject(previous);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reads the full screen including Event switches on a successful write", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(full)));
    expect(await client.updateEvents(accessToken, [pushOff])).toMatchObject({
      ...parseCoreScreen(fixture), partial: false, eventPreferences: { pushMaster: off, ...events },
    });
  });

  it("accepts a partial answer for the organizers' e-mail switch alone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(partial)));
    const result = await client.updateEvents(accessToken, [{ category: "event:messages", channel: "email", enabled: null }]);
    expect(result.partial).toBe(true);
    expect(result.eventPreferences.messages.email.effective).toBe(true);
  });

  it.each([
    { ...partial, master: {} },
    { ...partial, events: { ...events, messages: { email: on } } },
    { ...partial, events: { ...events, updates: { push: { ...muted, enabled: 1 } } } },
    { ...partial, events: { ...events, reminders: { push: on } } },
    { ...partial, teams: [{}] },
    { ...full, partial: true },
    { ...full, partial: "true" },
    { ...full, club: {} },
    fixture,
  ])("rejects an invalid Event response %#", async (response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(response)));
    expect((await failureOf(client.updateEvents(accessToken, [pushOff]))).failure).toBe("contract");
  });

  it.each([
    [], [pushOff, pushOff], [pushOff, { category: "club:haber", channel: "email", enabled: true }],
    [{ ...pushOff, channel: "email" }], [{ ...pushOff, enabled: "false" }],
    [{ ...pushOff, category: "event:updates", channel: "email" }],
    [{ ...pushOff, category: "event:reminders", channel: "email" }],
  ].map((items) => [items]))("rejects invalid or mixed changes %# before sending", async (items) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await failureOf(client.updateEvents(accessToken, items as never))).failure).toBe("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });
});

/** Core with its phone switches on: the account's two and, on the person's own top team, the work's. */
const phoneScreen = {
  ...full,
  account: { membership: { push: muted }, security: { push: off } },
  teams: (fixture.teams as { kinds: { calisma?: object } }[]).map((team) =>
    team.kinds.calisma ? { ...team, kinds: { ...team.kinds, calisma: { ...team.kinds.calisma, push: muted } } } : team),
};

describe("Phone preferences of the account and the team work", () => {
  const client = new CoreCommunicationPreferencesHttpClient(baseUrl);
  const membershipOff = { category: "account:membership", channel: "push", enabled: false } as const;
  const workOff = { category: "team:0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d01:calisma", channel: "push", enabled: false } as const;

  it("reads them beside the e-mail switches", () => {
    const view = parseCoreScreen(phoneScreen);
    expect(view.account).toEqual({ membership: { ...muted, from: null }, security: { ...off, from: null } });
    expect(view.teams[0]!.workPhone).toEqual({ ...muted, from: null });
    expect(view.teams[0]!.kinds).toEqual(parseCoreScreen(fixture).teams[0]!.kinds);
  });

  it("leaves the screen as it was for a core without them, or with them off", () => {
    const view = parseCoreScreen(fixture);
    expect(view).not.toHaveProperty("account");
    expect(JSON.stringify(view)).not.toContain("workPhone");
    // The team work's phone switch counts only beside the account's.
    expect(JSON.stringify(parseCoreScreen({ ...phoneScreen, account: undefined }))).not.toContain("workPhone");
  });

  it("drops switches it cannot read and keeps the News screen", () => {
    const warnings = spyOnLog("warn");
    const news = parseCoreScreen(fixture);
    for (const account of [null, {}, { membership: { push: muted } }, { membership: { push: on }, security: { push: off } }]) {
      const view = parseCoreScreen({ ...phoneScreen, account });
      expect(view).not.toHaveProperty("account");
      expect(view.teams).toEqual(news.teams);
    }
    expect(warnings).toHaveBeenCalledTimes(4);
    expect(JSON.parse(String(warnings.mock.calls[0]?.[0]))).toMatchObject({ msg: "phone_preferences_unreadable" });
  });

  it("writes them on the phone's channel, also while core cannot read the teams", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ ...partial, account: phoneScreen.account }));
    vi.stubGlobal("fetch", fetch);
    const result = await client.updateEvents(accessToken, [membershipOff]);
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ items: [membershipOff] });
    expect(result).toMatchObject({ partial: true, account: { membership: muted, security: off } });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(phoneScreen)));
    expect(await client.updateEvents(accessToken, [workOff])).toMatchObject({ partial: false, account: { security: off } });
  });

  it("takes an answer without them as a contract failure, and sends none on the e-mail channel", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(partial)));
    expect((await failureOf(client.updateEvents(accessToken, [membershipOff]))).failure).toBe("contract");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const change of [{ ...membershipOff, channel: "email" }, { ...workOff, category: workOff.category.replace("calisma", "haber") }, { ...membershipOff, category: "account:other" }]) {
      expect((await failureOf(client.updateEvents(accessToken, [change as never]))).failure).toBe("invalid_input");
    }
    expect((await failureOf(client.update(accessToken, [{ category: "account:membership", enabled: false }]))).failure).toBe("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Core communication preferences HTTP client", () => {
  it("requires a canonical credential-free HTTPS core origin", () => {
    for (const invalid of ["http://api.yildizskylab.com", "https://u:p@api.yildizskylab.com", "https://api.yildizskylab.com/v1"]) {
      expect(() => new CoreCommunicationPreferencesHttpClient(new URL(invalid))).toThrow(/Core API URL/);
    }
  });

  it("reads core's screen with the session bearer and keeps the e-mail cells", async () => {
    const fetch = vi.fn().mockResolvedValue(json(fixture));
    vi.stubGlobal("fetch", fetch);

    const view = await new CoreCommunicationPreferencesHttpClient(baseUrl).read(accessToken);

    expect(fetch).toHaveBeenCalledWith(
      new URL("https://api.yildizskylab.com/v1/users/me/communication-preferences"),
      expect.objectContaining({
        method: "GET",
        body: null,
        cache: "no-store",
        redirect: "error",
        headers: { accept: "application/json", authorization: "Bearer server-held-user-token" },
      }),
    );
    expect(view.master).toEqual({ explicit: null, enabled: true, origin: "default", from: null, effective: true });
    expect(view.club.haber).toEqual({ explicit: false, enabled: false, origin: "explicit", from: null, effective: false });
    const [own] = view.teams;
    expect(own?.code).toBe("WEBLAB");
    expect(own?.children.map(({ code }) => code)).toEqual(["FRONT", "BACK"]);
    // The Team work switch is the top team's; a sub-team has none of its own.
    expect(own?.kinds.calisma).toEqual({ explicit: null, enabled: true, origin: "default", from: null, effective: true });
    expect(own?.children[0]?.kinds).not.toHaveProperty("calisma");
    // BACK: the person is not in it, its News reaches them from WEBLAB ("üst ekipten").
    expect(own?.children[1]?.kinds.duyuru).toMatchObject({ origin: "default", from: weblab, enabled: true });
    expect(view.following[0]?.children[0]?.kinds.haber).toMatchObject({ origin: "inherited", from: airlab });
    expect(view.following[1]).toMatchObject({ hidden: true, displayName: "Gizli ekip", code: "", path: "" });
    expect(view.followable.map(({ code }) => code)).toEqual(["ROBOLAB", "SKYSEC"]);
    // Core still serves the open and click tracking member; the screen no longer shows it.
    expect(view).not.toHaveProperty("tracking");
    expect(view).not.toHaveProperty("eventPreferences");
  });

  it("reads a core without the tracking member as well", () => {
    const older = { ...fixture };
    delete older.tracking;
    expect(parseCoreScreen(older).master.enabled).toBe(true);
  });

  it("reads a core without the Team work switch as well", () => {
    const older = JSON.parse(JSON.stringify(fixture)) as { teams: Array<{ kinds: Record<string, unknown> }> };
    delete older.teams[0]!.kinds.calisma;
    const [own] = parseCoreScreen(older).teams;
    expect(own?.kinds.duyuru.enabled).toBe(true);
    expect(own?.kinds).not.toHaveProperty("calisma");
  });

  it("ignores channels and members it does not know", () => {
    const withPush = JSON.parse(JSON.stringify(fixture).replaceAll(
      '"email":{',
      '"push":{"explicit":null,"enabled":false,"origin":"default","effective":false},"email":{',
    )) as Record<string, unknown>;
    const view = parseCoreScreen({ ...withPush, channels: ["email", "push"], future: { x: 1 } });
    expect(view.master.enabled).toBe(true);
  });

  it.each([
    ["missing push master for Event switches", { ...fixture, events }],
    ["missing organizers' e-mail", { ...full, events: { ...events, messages: { push: muted } } }],
    ["push still effective under a muted master", { ...full, events: { ...events, updates: { push: on } } }],
    ["Event switches that are not an object", { ...full, events: null }],
  ])("keeps the News screen on %s", (_, body) => {
    const warnings = spyOnLog("warn");
    expect(parseCoreScreen(body)).toEqual(parseCoreScreen(fixture));
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warnings.mock.calls[0]?.[0]))).toMatchObject({ msg: "event_preferences_unreadable" });
  });

  it.each([
    ["no e-mail channel", { ...fixture, channels: ["push"] }],
    ["partial GET", { ...fixture, partial: true }],
    ["invalid partial flag", { ...fixture, partial: "false" }],
    ["a cell without e-mail", { ...fixture, master: { push: {} } }],
    ["teams that are not a list", { ...fixture, teams: {} }],
    ["no followable list", { ...fixture, followable: undefined }],
  ])("fails closed on %s", (_, body) => {
    expect(() => parseCoreScreen(body)).toThrow(CoreCommunicationPreferencesError);
  });

  it("writes the browser's changes on the e-mail channel and answers the new screen", async () => {
    const fetch = vi.fn().mockResolvedValue(json(fixture));
    vi.stubGlobal("fetch", fetch);

    await new CoreCommunicationPreferencesHttpClient(baseUrl).update(accessToken, [
      { category: `team:${weblab}:duyuru`, enabled: false },
      { category: "club:haber", enabled: null },
      { category: `team:${weblab}:calisma`, enabled: false },
    ]);

    const [, init] = fetch.mock.calls[0] as [URL, RequestInit];
    expect(init.method).toBe("PUT");
    expect(init.headers).toEqual({
      accept: "application/json",
      authorization: "Bearer server-held-user-token",
      "content-type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      items: [
        { category: `team:${weblab}:duyuru`, channel: "email", enabled: false },
        { category: "club:haber", channel: "email", enabled: null },
        { category: `team:${weblab}:calisma`, channel: "email", enabled: false },
      ],
    });
  });

  it("fails closed on a partial answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ ...fixture, partial: true })));
    const error = await failureOf(new CoreCommunicationPreferencesHttpClient(baseUrl).update(accessToken, [
      { category: "all", enabled: false },
    ]));
    expect(error.failure).toBe("contract");
  });

  it.each([
    ["no change", []],
    ["a push change on the News path", [pushOff]],
    ["a malformed category", [{ category: "team:a b:duyuru", enabled: true }]],
    ["the same category twice", [{ category: "all", enabled: true }, { category: "all", enabled: false }]],
    ["a value that is not a choice", [{ category: "all", enabled: "yes" }]],
  ])("refuses %s before calling core", async (_, update) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const failure = await failureOf(new CoreCommunicationPreferencesHttpClient(baseUrl).update(accessToken, update as never));
    expect(failure.failure).toBe("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [problem(503, "communication_preferences_unavailable"), "off", null],
    [problem(503, "communication_preference_teams_unavailable", { "retry-after": "30" }), "teams_unavailable", 30],
    [problem(503), "unavailable", null],
    [problem(400, "communication_preference_team_unknown"), "team_unknown", null],
    [problem(400, "communication_preference_invalid"), "rejected", null],
    [problem(401), "unauthorized", null],
    [problem(403, "communication_preference_person_only"), "forbidden", null],
    [problem(403, "communication_preference_subject_inactive"), "subject_inactive", null],
    [problem(500), "unavailable", null],
    [new Response(null, { status: 204 }), "contract", null],
    [new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }), "contract", null],
  ])("maps core's answer %# by status and code", async (response, failure, retryAfter) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    const error = await failureOf(new CoreCommunicationPreferencesHttpClient(baseUrl).read(accessToken));
    expect(error.failure).toBe(failure);
    expect(error.retryAfterSeconds).toBe(retryAfter);
  });

  it("reports an unreachable core without its address or the token", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:443 Bearer server-held-user-token")));
    const error = await failureOf(new CoreCommunicationPreferencesHttpClient(baseUrl).read(accessToken));
    expect(error.failure).toBe("unavailable");
    expect(error.message).not.toMatch(/10\.0\.0\.1|server-held/);
  });
});

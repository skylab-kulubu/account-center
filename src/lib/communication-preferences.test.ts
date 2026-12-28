import { describe, expect, it } from "vitest";
import {
  categoryGroupId,
  eventMessageFocus,
  isPreferenceCategory,
  parseCommunicationPreferencesView,
  preferenceFocus,
  preferencesLoginHref,
  preferencesPath,
} from "@/lib/communication-preferences";
import { normalizeReturnTo } from "@/server/auth/oidc-flow";
import { allowedReturnQuery } from "@/lib/return-query";

const groupId = "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d01";
const cell = { explicit: null, enabled: true, origin: "default", from: null, effective: true };

function view(overrides: Record<string, unknown> = {}) {
  return {
    master: cell,
    club: { duyuru: cell, haber: cell },
    teams: [{
      groupId,
      code: "WEBLAB",
      displayName: "Web Laboratuvarı",
      path: "/UYELER/YAZILIM/WEBLAB",
      member: true,
      hidden: false,
      kinds: { duyuru: cell, haber: { ...cell, origin: "inherited", from: groupId } },
      children: [],
    }],
    following: [],
    followable: [{ groupId: "robolab", code: "ROBOLAB", displayName: "Robotik", path: "/UYELER/ROBOLAB" }],
    ...overrides,
  };
}

describe("communication preference categories", () => {
  it.each([
    "all",
    "club:duyuru",
    "club:haber",
    `team:${groupId}:duyuru`,
    "team:a.b_c-d:haber",
    `team:${groupId}:calisma`,
  ])("accepts %s", (category) => expect(isPreferenceCategory(category)).toBe(true));

  it.each([
    "",
    "club",
    "club:news",
    "club:calisma",
    "event:messages",
    "all:duyuru",
    "team::duyuru",
    "team:-leading:duyuru",
    `team:${"a".repeat(65)}:duyuru`,
    "team:a/b:duyuru",
    "team:a:duyuru:extra",
    "TEAM:a:duyuru",
  ])("refuses %j", (category) => expect(isPreferenceCategory(category)).toBe(false));

  it("names the team of a team category only", () => {
    expect(categoryGroupId(`team:${groupId}:haber`)).toBe(groupId);
    expect(categoryGroupId("club:haber")).toBeNull();
    expect(categoryGroupId("all")).toBeNull();
  });
});

describe("the mail link's focus", () => {
  it("keeps the Event message link separate from News switches", () => {
    const focus = eventMessageFocus("email", "event:messages");
    expect(focus).toBe("event:messages");
    expect(preferenceFocus("email", focus)).toBeNull();
    const path = "/communication-preferences?kanal=email&kategori=event%3Amessages";
    expect(preferencesPath(focus)).toBe(path);
    expect(preferencesLoginHref(focus)).toBe(`/login?returnTo=${encodeURIComponent(path)}`);
    expect(normalizeReturnTo(path)).toBe(path);
    expect(normalizeReturnTo(`https://example.invalid${path}`)).toBe("/");
    expect(allowedReturnQuery("/security", new URLSearchParams(path.split("?")[1]))).toBe("");
  });

  it.each([
    "kategori=event:messages", "kanal=email", "kanal=push&kategori=event:messages",
    "kanal=email&kanal=email&kategori=event:messages", "kanal=email&kategori=event:messages&kategori=event:messages",
    "kanal=email&kategori=event:reminders", "kanal=email&kategori=event:updates", "kanal=email&kategori=event:messages:extra",
  ])("does not focus an Event switch for %s", (query) => {
    const params = new URLSearchParams(query);
    expect(eventMessageFocus(params.getAll("kanal"), params.getAll("kategori"))).toBeNull();
    expect(allowedReturnQuery("/communication-preferences", params)).not.toContain("kategori=");
  });

  it("keeps a well-formed category on the e-mail channel", () => {
    expect(preferenceFocus("email", `team:${groupId}:duyuru`)).toBe(`team:${groupId}:duyuru`);
    expect(preferenceFocus(undefined, "club:haber")).toBe("club:haber");
  });

  it("drops another channel, a repeated parameter and a malformed category", () => {
    expect(preferenceFocus("push", "club:haber")).toBeNull();
    expect(preferenceFocus("email", ["club:haber", "all"])).toBeNull();
    expect(preferenceFocus("email", "team:<script>:duyuru")).toBeNull();
    expect(preferenceFocus("email", undefined)).toBeNull();
  });

  it("survives the login round trip only in its allow-listed form", () => {
    const search = new URLSearchParams({ kanal: "email", kategori: `team:${groupId}:duyuru`, t: "unsubscribe-token" });
    expect(allowedReturnQuery("/communication-preferences", search))
      .toBe(`?kanal=email&kategori=team%3A${groupId}%3Aduyuru`);
    expect(allowedReturnQuery("/communication-preferences", new URLSearchParams({ kanal: "sms", kategori: "x" }))).toBe("");
    expect(allowedReturnQuery("/club-profile", search)).toBe("");
  });
});

describe("the screen's own links", () => {
  it("keep the mail's row, and only a well-formed one", () => {
    expect(preferencesPath(null)).toBe("/communication-preferences");
    expect(preferencesPath("team:<x>:duyuru")).toBe("/communication-preferences");
    expect(preferencesPath(`team:${groupId}:haber`))
      .toBe(`/communication-preferences?kanal=email&kategori=team%3A${groupId}%3Ahaber`);
  });

  it("come back from a login unchanged", () => {
    const path = preferencesPath("club:duyuru");
    expect(normalizeReturnTo(path)).toBe(path);
    expect(preferencesLoginHref("club:duyuru")).toBe(`/login?returnTo=${encodeURIComponent(path)}`);
  });
});

describe("the browser's view parser", () => {
  it("reads the BFF view", () => {
    const parsed = parseCommunicationPreferencesView(view());
    expect(parsed?.teams[0]?.kinds.haber).toEqual({ ...cell, origin: "inherited", from: groupId });
    expect(parsed?.followable).toHaveLength(1);
    // A core without the Team work switch.
    expect(parsed?.teams[0]?.kinds).not.toHaveProperty("calisma");
  });

  it("reads the Team work switch where there is one", () => {
    const [team] = view().teams;
    const work = { ...cell, explicit: false, enabled: false, origin: "explicit", effective: false };
    const parsed = parseCommunicationPreferencesView(view({ teams: [{ ...team, kinds: { ...team!.kinds, calisma: work } }] }));
    expect(parsed?.teams[0]?.kinds.calisma).toEqual(work);
    expect(parseCommunicationPreferencesView(view({ teams: [{ ...team, kinds: { ...team!.kinds, calisma: true } }] }))).toBeNull();
  });

  it.each([
    ["a missing master switch", { master: undefined }],
    ["an unknown origin", { master: { ...cell, origin: "parent" } }],
    ["a malformed from", { master: { ...cell, from: "../x" } }],
    ["a missing kind", { club: { duyuru: cell } }],
    ["a control character in a name", { followable: [{ groupId: "x", code: "X", displayName: "a\u0000b", path: "" }] }],
    ["a row without children", { following: [{ ...view().teams[0], children: undefined }] }],
    ["a malformed group id", { following: [{ ...view().teams[0], groupId: "a b" }] }],
  ])("fails closed on %s", (_, overrides) => {
    expect(parseCommunicationPreferencesView(view(overrides))).toBeNull();
  });

  it("ignores a tracking member, whatever its shape", () => {
    for (const tracking of [{ enabled: false, effective: false }, { enabled: "no" }, true, null]) {
      const parsed = parseCommunicationPreferencesView(view({ tracking }));
      expect(parsed).not.toBeNull();
      expect(parsed).not.toHaveProperty("tracking");
    }
  });

  it("refuses a tree deeper than any team tree", () => {
    let row: Record<string, unknown> = { ...view().teams[0], children: [] };
    for (let depth = 0; depth < 20; depth += 1) row = { ...view().teams[0], children: [row] };
    expect(parseCommunicationPreferencesView(view({ teams: [row] }))).toBeNull();
  });
});

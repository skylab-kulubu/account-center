import { describe, expect, it } from "vitest";
import { inboxLinkHref, parseInboxCounts, parseInboxItem, parseInboxPage } from "@/lib/inbox";

const raw = {
  id: "5d0c2f9e-0000-4000-8000-000000000001",
  type: "event.ticket-created",
  title: "Kodlama Gecesi biletin hazır",
  summary: "10.11.2026 18:30 · D-Blok",
  link: "/events/6f1c",
  created_at: "2026-10-25T09:00:00Z",
  seen_at: null,
  read_at: null,
  archived_at: null,
  later_member: "ignored",
};

describe("inbox contract", () => {
  it("reads SkyNotify's item and page, ignoring members it does not know", () => {
    expect(parseInboxItem(raw)).toEqual({
      id: raw.id,
      type: raw.type,
      title: raw.title,
      summary: raw.summary,
      link: raw.link,
      createdAt: raw.created_at,
      seenAt: null,
      readAt: null,
    });
    expect(parseInboxPage({ items: [raw], next_cursor: "abc_DEF-123" })?.nextCursor).toBe("abc_DEF-123");
    expect(parseInboxPage({ items: [], next_cursor: null })).toEqual({ items: [], nextCursor: null });
  });

  it("reads an item without a link, as SkyNotify answers it (`null`), and one whose link is missing or empty", () => {
    const { link: _link, ...missing } = raw;
    void _link;
    for (const item of [{ ...raw, link: null }, { ...raw, link: "" }, missing]) {
      expect(parseInboxItem(item)).toMatchObject({ id: raw.id, link: "" });
      expect(parseInboxPage({ items: [item], next_cursor: null })).not.toHaveProperty("skipped");
    }
  });

  it("leaves out an item it cannot read, counts it and keeps the others and the cursor", () => {
    const readAt = "2026-10-25T10:00:00Z";
    const page = parseInboxPage({
      items: [{ ...raw, link: 7 }, raw, { ...raw, title: "", read_at: readAt }, null],
      next_cursor: "next_1",
    });
    expect(page?.items.map(({ title }) => title)).toEqual([raw.title]);
    expect(page?.nextCursor).toBe("next_1");
    expect(page?.skipped).toEqual({ count: 3, unread: 2 });
    expect(parseInboxPage({ items: [{ ...raw, id: "../x" }], next_cursor: "next_1" })).toEqual({
      items: [],
      nextCursor: "next_1",
      skipped: { count: 1, unread: 1 },
    });
  });

  it("fails closed on a body that is not the documented one", () => {
    for (const bad of [
      { ...raw, id: "../x" },
      { ...raw, title: "" },
      { ...raw, title: "x".repeat(201) },
      { ...raw, created_at: "yesterday" },
      { ...raw, read_at: 5 },
      { ...raw, type: "Event Ticket" },
      { ...raw, link: 7 },
      { ...raw, link: "x".repeat(2049) },
    ]) {
      expect(parseInboxItem(bad)).toBeNull();
    }
    expect(parseInboxPage({ items: [raw], next_cursor: "has space" })).toBeNull();
    expect(parseInboxPage({ next_cursor: null })).toBeNull();
    expect(parseInboxPage({ items: Array.from({ length: 101 }, () => raw), next_cursor: null })).toBeNull();
  });

  it("reads the counts", () => {
    expect(parseInboxCounts({ unseen: 2, unread: 5 })).toEqual({ unseen: 2, unread: 5 });
    expect(parseInboxCounts({ unseen: -1, unread: 5 })).toBeNull();
    expect(parseInboxCounts({ unseen: 1.5, unread: 5 })).toBeNull();
  });

  it("opens only https addresses on yildizskylab.com; sky-app's paths have no web link", () => {
    expect(inboxLinkHref("https://yildizskylab.com/sertifika/AB12")).toBe("https://yildizskylab.com/sertifika/AB12");
    expect(inboxLinkHref("https://my.yildizskylab.com/communication-preferences")).toBe("https://my.yildizskylab.com/communication-preferences");
    for (const none of [
      "",
      "/events/6f1c",
      "http://yildizskylab.com/x",
      "https://yildizskylab.com.evil.example/x",
      "https://evilyildizskylab.com/x",
      "https://user@yildizskylab.com/x",
      "https://yildizskylab.com:8443/x",
      "javascript:alert(1)",
    ]) {
      expect(inboxLinkHref(none), none).toBeNull();
    }
  });
});

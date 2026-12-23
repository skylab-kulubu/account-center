// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { SkyNotifyInboxError, SkyNotifyInboxHttpClient } from "@/server/skynotify/inbox-client";
import { spyOnLog } from "@/test/log-capture";

const base = new URL("https://api.yildizskylab.com/api/skynotify");
const token = "server-held-user-token";
const item = {
  id: "5d0c2f9e-0000-4000-8000-000000000001",
  type: "event.ticket-created",
  title: "Kodlama Gecesi biletin hazır",
  summary: "",
  link: "/events/6f1c",
  created_at: "2026-10-25T09:00:00Z",
  seen_at: null,
  read_at: null,
  archived_at: null,
};

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(SkyNotifyInboxError);
  return (error as SkyNotifyInboxError).failure;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SkyNotify inbox HTTP client", () => {
  it("requires an HTTPS base without credentials, query or fragment and keeps its path", () => {
    for (const invalid of ["http://api.yildizskylab.com/api/skynotify", "https://u:p@api.yildizskylab.com", "https://api.yildizskylab.com/?x=1"]) {
      expect(() => new SkyNotifyInboxHttpClient(new URL(invalid))).toThrow(/SkyNotify API URL/);
    }
  });

  it("lists under the base path with the person's bearer, a page size and the cursor", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ items: [item], next_cursor: "next_1" }));
    vi.stubGlobal("fetch", fetch);

    const page = await new SkyNotifyInboxHttpClient(base).list(token, "cursor_1");

    expect(page.items.map(({ id }) => id)).toEqual([item.id]);
    expect(page.nextCursor).toBe("next_1");
    const [url, init] = fetch.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe("https://api.yildizskylab.com/api/skynotify/v1/me/inbox?limit=30&cursor=cursor_1");
    expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${token}`);
  });

  it("lists and marks an item without a link, and logs nothing about it", async () => {
    const warnings = spyOnLog("warn");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(json({ items: [{ ...item, link: null }], next_cursor: null }))
      .mockResolvedValueOnce(json({ ...item, link: null, archived_at: "2026-10-25T10:00:00Z" })));
    const client = new SkyNotifyInboxHttpClient(base);

    expect((await client.list(token)).items).toMatchObject([{ id: item.id, link: "" }]);
    await expect(client.mark(token, item.id, "archive")).resolves.toMatchObject({ link: "" });
    expect(warnings).not.toHaveBeenCalled();
  });

  it("logs how many items it could not read, and nothing of what they hold", async () => {
    const warnings = spyOnLog("warn");
    const unreadable = { ...item, id: "5d0c2f9e-0000-4000-8000-000000000002", title: "Gizli başlık", summary: "Gizli özet", link: 7 };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ items: [unreadable, item], next_cursor: "next_1" })));

    const page = await new SkyNotifyInboxHttpClient(base).list(token);

    expect(page).toMatchObject({ items: [{ id: item.id }], nextCursor: "next_1", skipped: { count: 1, unread: 1 } });
    expect(warnings).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(warnings.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({ msg: "inbox_items_skipped", skipped: 1, shown: 1 });
    expect(Object.keys(line).sort()).toEqual(["level", "msg", "service", "shown", "skipped", "time"]);
  });

  it("marks one item and all of them by POST", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ ...item, read_at: "2026-10-25T10:00:00Z" }))
      .mockResolvedValueOnce(json({ updated: 3 }))
      .mockResolvedValueOnce(json({ unseen: 0, unread: 2 }));
    vi.stubGlobal("fetch", fetch);
    const client = new SkyNotifyInboxHttpClient(base);

    await expect(client.mark(token, item.id, "read")).resolves.toMatchObject({ readAt: "2026-10-25T10:00:00Z" });
    await expect(client.markAll(token, "seen-all")).resolves.toBe(3);
    await expect(client.counts(token)).resolves.toEqual({ unseen: 0, unread: 2 });
    expect(fetch.mock.calls.map(([url, init]) => `${(init as RequestInit).method} ${(url as URL).pathname}`)).toEqual([
      `POST /api/skynotify/v1/me/inbox/${item.id}/read`,
      "POST /api/skynotify/v1/me/inbox/seen-all",
      "GET /api/skynotify/v1/me/inbox/counts",
    ]);
  });

  it("maps refusals by status and fails closed on a body it does not know", async () => {
    const client = new SkyNotifyInboxHttpClient(base);
    for (const [status, failure] of [[401, "unauthorized"], [403, "forbidden"], [404, "not_found"], [400, "rejected"], [503, "unavailable"]] as const) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ code: "x" }, status)));
      expect(await failureOf(client.counts(token))).toBe(failure);
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ unseen: "two" })));
    expect(await failureOf(client.counts(token))).toBe("contract");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network")));
    expect(await failureOf(client.counts(token))).toBe("unavailable");
  });

  it("sends nothing for an id, action or cursor it does not take", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const client = new SkyNotifyInboxHttpClient(base);
    expect(await failureOf(client.mark(token, "../admin", "read"))).toBe("invalid_input");
    expect(await failureOf(client.mark(token, item.id, "delete" as never))).toBe("invalid_input");
    expect(await failureOf(client.list(token, "a b"))).toBe("invalid_input");
    expect(fetch).not.toHaveBeenCalled();
  });

  describe("email delivery", () => {
    it("reads the person's own suppressed addresses with their bearer and drops the dates", async () => {
      const fetch = vi.fn().mockResolvedValue(json({
        undeliverable: [{ address: "ada@example.com", since: "2026-10-25T09:00:00Z" }],
      }));
      vi.stubGlobal("fetch", fetch);

      expect(await new SkyNotifyInboxHttpClient(base).undeliverableAddresses(token)).toEqual(["ada@example.com"]);
      const [url, init] = fetch.mock.calls[0] as [URL, RequestInit];
      expect(url.href).toBe("https://api.yildizskylab.com/api/skynotify/v1/me/email-delivery");
      expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${token}`);
    });

    it("answers an empty list as nothing undeliverable", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ undeliverable: [] })));
      expect(await new SkyNotifyInboxHttpClient(base).undeliverableAddresses(token)).toEqual([]);
    });

    it.each([
      ["no list", {}],
      ["a row without a date", { undeliverable: [{ address: "ada@example.com" }] }],
      ["an empty address", { undeliverable: [{ address: "", since: "2026-10-25T09:00:00Z" }] }],
      ["too many rows", { undeliverable: Array.from({ length: 51 }, (_, index) => ({ address: `a${index}@example.com`, since: "x" })) }],
    ])("refuses %s as contract drift", async (_label, body) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(body)));
      expect(await failureOf(new SkyNotifyInboxHttpClient(base).undeliverableAddresses(token))).toBe("contract");
    });

    it("maps a refused bearer and an outage", async () => {
      vi.stubGlobal("fetch", vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockRejectedValueOnce(new TypeError("fetch failed")));
      const client = new SkyNotifyInboxHttpClient(base);
      expect(await failureOf(client.undeliverableAddresses(token))).toBe("unauthorized");
      expect(await failureOf(client.undeliverableAddresses(token))).toBe("unavailable");
      expect(await failureOf(client.undeliverableAddresses(token))).toBe("unavailable");
    });
  });
});

"use client";

import { Archive, BellOff, Check, Inbox, MailOpen } from "lucide-react";
import { Button, IconButton, Notice, StatusDot } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { EmptyState } from "@/components/ui-states";
import { INBOX_RETENTION_DAYS, INBOX_SEEN_EVENT, inboxLinkHref } from "@/lib/inbox";
import type { InboxItem, InboxItemAction, InboxPage } from "@/lib/inbox";
import { refreshBrowserSession } from "@/lib/session-refresh";

const ROUTE = "/api/account/inbox";

const WHEN = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

function when(value: string) {
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? "" : WHEN.format(at);
}

type Problem = { title: string; detail: string; status: number; code?: string };

/** Why the inbox is not shown: off in this environment (no SkyNotify), or a failure worth a retry or a fresh login. */
export function InboxNotice({ problem }: { problem: Problem }) {
  const off = problem.code === "inbox_disabled";
  if (problem.code === "inbox_not_enabled") {
    // The session's token does not name SkyNotify: before e-skylab-keycloak's iletişim-servisi 04 is
    // released a new login would not change that, so nothing is offered but the sentence.
    return (
      <Notice icon={BellOff} title={problem.title} tone="info">
        {problem.detail || undefined}
      </Notice>
    );
  }
  return (
    <Notice
      action={off ? undefined : problem.status === 401 ? (
        <Button render={<Link href="/login?returnTo=%2Fnotifications" />} size="sm" variant="link">Yeniden giriş yap</Button>
      ) : (
        <Button render={<Link href="/notifications" />} size="sm" variant="link">Yeniden dene</Button>
      )}
      icon={off ? BellOff : undefined}
      title={problem.title}
      tone={off ? "info" : "warning"}
    >
      {problem.detail || undefined}
    </Notice>
  );
}

async function post(path: string, csrfToken: string) {
  const response = await fetch(path, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "x-csrf-token": csrfToken },
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<unknown>;
}

function itemOf(body: unknown): InboxItem | null {
  return typeof body === "object" && body !== null && "item" in body ? (body as { item: InboxItem }).item : null;
}

/**
 * The person's in-app inbox, newest first: unread items stand out, each opens
 * its link (an address on yildizskylab.com; sky-app's own paths open in
 * sky-app), and can be marked read, unread or archived. Opening the page marks
 * everything seen, which clears the badge.
 */
export function InboxList({ initial, csrfToken }: { initial: InboxPage; csrfToken: string }) {
  const [items, setItems] = useState(initial.items);
  const [nextCursor, setNextCursor] = useState(initial.nextCursor);
  const [skipped, setSkipped] = useState(initial.skipped ?? { count: 0, unread: 0 });
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // Once per page view: React's development double mount (Strict Mode) keeps refs, so this holds there too.
  const seenSent = useRef(false);
  useEffect(() => {
    if (seenSent.current) return;
    seenSent.current = true;
    // After the shell's session refresh (shared, one at a time): never beside it with the same handle.
    void refreshBrowserSession(csrfToken)
      .catch(() => undefined)
      .then(() => post(`${ROUTE}/seen-all`, csrfToken))
      .then(() => window.dispatchEvent(new Event(INBOX_SEEN_EVENT)))
      .catch(() => undefined);
  }, [csrfToken]);

  async function run(key: string, operation: () => Promise<void>) {
    setPending(key);
    setFailed(false);
    try {
      await operation();
    } catch {
      setFailed(true);
    } finally {
      setPending(null);
    }
  }

  const mark = (item: InboxItem, action: InboxItemAction) =>
    run(`${item.id}:${action}`, async () => {
      const body = await post(`${ROUTE}/items/${encodeURIComponent(item.id)}/${action}`, csrfToken);
      if (action === "archive") {
        setItems((current) => current.filter(({ id }) => id !== item.id));
        return;
      }
      const updated = itemOf(body);
      if (updated) setItems((current) => current.map((row) => (row.id === item.id ? updated : row)));
    });

  const readAll = () =>
    run("read-all", async () => {
      await post(`${ROUTE}/read-all`, csrfToken);
      const now = new Date().toISOString();
      setItems((current) => current.map((row) => ({ ...row, readAt: row.readAt ?? now, seenAt: row.seenAt ?? now })));
      setSkipped((current) => ({ ...current, unread: 0 }));
    });

  const more = () =>
    run("more", async () => {
      if (!nextCursor) return;
      const response = await fetch(`${ROUTE}?cursor=${encodeURIComponent(nextCursor)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error(String(response.status));
      const { page } = (await response.json()) as { page: InboxPage };
      setItems((current) => [...current, ...page.items.filter(({ id }) => !current.some((row) => row.id === id))]);
      setNextCursor(page.nextCursor);
      const left = page.skipped;
      if (left) setSkipped((current) => ({ count: current.count + left.count, unread: current.unread + left.unread }));
    });

  // SkyNotify marks every item, also one this page could not show.
  const unread = skipped.unread > 0 || items.some(({ readAt }) => readAt === null);

  return (
    <section className="flex flex-col" aria-labelledby="inbox-heading">
      <h2 id="inbox-heading" className="sr-only">Bildirimler</h2>
      <div aria-live="polite" className="*:mb-3">
        {failed ? (
          <Notice role={undefined} tone="warning">İşlem tamamlanamadı. Biraz sonra yeniden dene.</Notice>
        ) : null}
      </div>

      {items.length === 0 ? (
        <EmptyState icon={Inbox} title={skipped.count > 0 ? "Bildirimler gösterilemiyor." : "Bildirim yok."} />
      ) : (
        <>
          <Button
            aria-busy={pending === "read-all"}
            className="self-end"
            disabled={!unread || pending !== null}
            onClick={readAll}
            size="lg"
            type="button"
            variant="link"
          >
            Hepsini okundu yap
          </Button>
          <SettingsGroup>
            {items.map((item) => {
              const isUnread = item.readAt === null;
              return (
                <SettingsRow
                  detail={(
                    <>
                      {item.summary ? <><span className="block">{item.summary}</span>{" "}</> : null}
                      <time className="block" dateTime={item.createdAt}>{when(item.createdAt)}</time>
                    </>
                  )}
                  href={inboxLinkHref(item.link) ?? undefined}
                  icon={isUnread ? <StatusDot glow={false} label="Okunmadı" tone="brand" /> : <span aria-hidden="true" className="size-1.5 shrink-0" />}
                  key={item.id}
                  title={item.title}
                  trailing={(
                    <>
                      <IconButton
                        disabled={pending !== null}
                        icon={isUnread ? Check : MailOpen}
                        label={isUnread ? `${item.title}: okundu yap` : `${item.title}: okunmadı yap`}
                        onClick={() => void mark(item, isUnread ? "read" : "unread")}
                        size="icon-lg"
                        title={isUnread ? "Okundu yap" : "Okunmadı yap"}
                        type="button"
                        variant="ghost"
                      />
                      <IconButton
                        disabled={pending !== null}
                        icon={Archive}
                        label={`${item.title}: arşivle`}
                        onClick={() => void mark(item, "archive")}
                        size="icon-lg"
                        title="Arşivle"
                        type="button"
                        variant="ghost"
                      />
                    </>
                  )}
                />
              );
            })}
          </SettingsGroup>
        </>
      )}

      {nextCursor ? (
        <Button
          aria-busy={pending === "more"}
          className="self-center"
          disabled={pending !== null}
          onClick={() => void more()}
          size="lg"
          type="button"
          variant="link"
        >
          Daha eski bildirimler
        </Button>
      ) : null}

      <p className="mt-2 px-4 text-xs text-muted-foreground">Bildirimler {INBOX_RETENTION_DAYS} gün tutulur.</p>
    </section>
  );
}

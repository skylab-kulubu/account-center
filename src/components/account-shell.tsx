"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { EnvironmentBadge, EnvironmentStrip } from "@/components/environment-strip";
import { SIGN_OUT_FORM_ID } from "@/components/account-menu";
import { ShellBrand } from "@/components/shell-brand";
import { ShellInboxContext } from "@/components/shell-inbox";
import { accountRouteDepth, accountSections, matchAccountRoute } from "@/config/account-routes";
import type { AccountSectionPath } from "@/config/account-routes";
import { clearDraft, readDraft } from "@/lib/access-request-draft";
import { INBOX_SEEN_EVENT } from "@/lib/inbox";
import { refreshBrowserSession } from "@/lib/session-refresh";

export const SESSION_REFRESH_INTERVAL_MS = 5 * 60 * 1_000;

/** The phone layout's width (account.css): no side menu, each page opens from the home list. */
export const PHONE_LAYOUT_QUERY = "(max-width: 768px)";

/**
 * On a phone a page replaces the whole screen, as in Meta's Accounts Center. After an in-app move
 * (never on the first paint) the focus starts at the new page's content, so the keyboard and a
 * screen reader do not stay on the link that is gone, with or without motion; a page that already
 * put the focus inside itself (an `autoFocus` field) keeps it, and so does an open dialog (Sudo
 * mode's outlives a move back), which holds the focus until it closes. Then the page slides in: from the right when it
 * lies deeper (home list, section, page under it), from the left on the way back, not when the
 * reader asks for less motion. The content element is animated, not re-created, so the loading
 * state and the page that replaces it slide once.
 */
function usePageSlide(pathname: string) {
  const content = useRef<HTMLElement>(null);
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = pathname;
    const element = content.current;
    if (from === pathname || !element) return;
    if (typeof window.matchMedia !== "function" || !window.matchMedia(PHONE_LAYOUT_QUERY).matches) return;
    const focused = document.activeElement;
    const kept = element.contains(focused) || focused?.closest('[role="dialog"], [role="alertdialog"]');
    if (!kept) element.focus({ preventScroll: true });
    if (typeof element.animate !== "function") return;
    // The system's reduce-motion setting, or the one skylcn-ui remembers (`data-motion` on <html>)
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced") return;
    const offset = accountRouteDepth(pathname) < accountRouteDepth(from) ? "-48px" : "48px";
    element.animate(
      [{ transform: `translateX(${offset})`, opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 240, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
    );
  }, [pathname]);
  return content;
}

/**
 * The inbox's unseen count for the navigation badge (`GET /api/account/inbox/counts`), read when
 * the shell opens and when the window comes back; cleared when the inbox page marks all seen.
 * Off (null) without SkyNotify, and on any failure: a badge is a hint, never an error.
 */
export function useInboxUnseen(enabled: boolean, csrfToken: string) {
  const [unseen, setUnseen] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // After the session refresh the shell sends at the same moments (mount, focus): a read beside a
    // rotating refresh would carry the handle the refresh is replacing.
    const read = () => {
      void refreshBrowserSession(csrfToken)
        .catch(() => undefined)
        .then(() => fetch("/api/account/inbox/counts", { cache: "no-store", credentials: "same-origin" }))
        .then(async (response) => (response.ok ? ((await response.json()) as { counts?: { unseen?: unknown } }) : null))
        .then((body) => {
          const value = body?.counts?.unseen;
          if (!cancelled) setUnseen(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);
        })
        .catch(() => undefined);
    };
    const seen = () => setUnseen(0);
    read();
    window.addEventListener("focus", read);
    window.addEventListener(INBOX_SEEN_EVENT, seen);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", read);
      window.removeEventListener(INBOX_SEEN_EVENT, seen);
    };
  }, [enabled, csrfToken]);
  return unseen;
}

/** The sign-out the account menu submits (`SIGN_OUT_FORM_ID`): a same-origin POST with the session's CSRF token. */
function SignOutForm({ csrfToken }: { csrfToken: string }) {
  return (
    <form id={SIGN_OUT_FORM_ID} action="/api/auth/logout" method="post" hidden onSubmit={clearDraft}>
      <input type="hidden" name="csrfToken" value={csrfToken} />
    </form>
  );
}

function SectionLink({
  href,
  active,
  badge,
}: {
  href: AccountSectionPath;
  active: boolean;
  badge: number | null;
}) {
  const section = accountSections.find((candidate) => candidate.href === href)!;
  const Icon = section.icon;
  return (
    <Link className="shell-nav__link" data-active={active || undefined} href={href} aria-current={active ? "page" : undefined}>
      <Icon aria-hidden="true" size={18} strokeWidth={1.8} />
      <span className="shell-nav__label">{section.label}</span>
      {badge ? (
        <span className="shell-nav__badge">
          {badge > 99 ? "99+" : badge}
          <span className="sr-only"> yeni bildirim</span>
        </span>
      ) : null}
    </Link>
  );
}

/**
 * Account Center's frame. The top bar is the one every SKY LAB product draws: the mark and the
 * product name at the top left, the sandbox badge and the account button at the top right. The
 * mark and the name open the club's app launcher when core lists other apps for the person
 * (`ShellBrand`). On wide screens the six sections are a menu at the left (Google Account,
 * Microsoft My Account). Phones follow Meta's Accounts Center instead: no menu, the home page
 * lists the sections, every page opens full width with a back arrow (`AccountPageHeader`) and
 * slides in. Inside SkyApp's WebView, whose own bar carries back, close and the account, the top
 * bar is left out.
 */
export function AccountShell({
  children,
  logoutCsrfToken,
  person = null,
  account = null,
  brand = null,
  strip = null,
  embedded = false,
  inboxEnabled = false,
  sandbox = false,
}: Readonly<{
  children: React.ReactNode;
  logoutCsrfToken: string;
  /** The signed-in person's opaque key (`personKey`). */
  person?: string | null;
  /** The account button and menu at the top right (`ShellAccount`, streamed in by the layout). */
  account?: ReactNode;
  /** The mark and the product name at the top left (`ShellBrand`, streamed in by the layout with the apps core lists); the plain brand without it. */
  brand?: ReactNode;
  /** A line over every page, under the top bar (`MembershipStrip`); it draws nothing until it has something to say. */
  strip?: ReactNode;
  /** Opened inside SkyApp's WebView, whose own top bar handles back, close and the account. */
  embedded?: boolean;
  /** SkyNotify is configured (`SKYNOTIFY_API_URL`): Bildirimler is shown and its badge read. */
  inboxEnabled?: boolean;
  /** This Account Center serves the sandbox: a strip at the top and a badge beside the account. */
  sandbox?: boolean;
}>) {
  const pathname = usePathname();
  const router = useRouter();
  const current = matchAccountRoute(pathname)?.section ?? null;
  const unseen = useInboxUnseen(inboxEnabled, logoutCsrfToken);
  const inbox = useMemo(() => ({ enabled: inboxEnabled, unseen }), [inboxEnabled, unseen]);
  const content = usePageSlide(pathname);

  // An unsent access request that is old or somebody else's is deleted by the read, whichever page opens.
  useEffect(() => {
    if (person !== null) readDraft(person);
  }, [person]);

  useEffect(() => {
    const refresh = () => {
      void refreshBrowserSession(logoutCsrfToken)
        .then((response) => {
          if (response.status !== 401) return;
          const { pathname: page, search } = window.location;
          router.replace(`/login?returnTo=${encodeURIComponent(page + search)}`);
        })
        .catch(() => undefined);
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };

    refresh();
    const timer = window.setInterval(refresh, SESSION_REFRESH_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [logoutCsrfToken, router]);

  const sections = accountSections
    .map(({ href }) => href)
    .filter((href) => inboxEnabled || href !== "/notifications");
  const badgeFor = (href: AccountSectionPath) => (href === "/notifications" ? unseen : null);

  return (
    <div className="shell" data-embedded={embedded ? "skyapp" : undefined}>
      <EnvironmentStrip sandbox={sandbox} withLabel={embedded} />
      <a className="skip-link" href="#main-content">İçeriğe geç</a>
      <SignOutForm csrfToken={logoutCsrfToken} />

      {embedded ? null : (
        <header className="shell-bar">
          {brand ?? <ShellBrand />}
          <div className="shell-bar__end">
            <EnvironmentBadge sandbox={sandbox} />
            {account}
          </div>
        </header>
      )}

      {/* Without the top bar the sandbox's "Sandbox" tab hangs over this line */}
      <div className="shell-strip" data-under-tab={(embedded && sandbox) || undefined}>{strip}</div>

      <div className="shell-body">
        <nav className="shell-nav" aria-label="Hesap ayarları">
          {sections.map((href) => (
            <SectionLink key={href} href={href} active={current === href} badge={badgeFor(href)} />
          ))}
        </nav>
        <main className="shell-content" id="main-content" tabIndex={-1} ref={content}>
          <ShellInboxContext value={inbox}>{children}</ShellInboxContext>
        </main>
      </div>
    </div>
  );
}

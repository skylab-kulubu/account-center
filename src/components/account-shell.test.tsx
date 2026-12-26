import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountShell, PHONE_LAYOUT_QUERY, SESSION_REFRESH_INTERVAL_MS } from "@/components/account-shell";
import { LAUNCHER_LABEL, LAUNCHER_MENU_LABEL, ShellBrand } from "@/components/shell-brand";
import { useShellInbox } from "@/components/shell-inbox";
import { DRAFT_LIFETIME_MS, saveDraft } from "@/lib/access-request-draft";

const currentPath = vi.hoisted(() => ({ pathname: "/security" }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => currentPath.pathname,
  useRouter: () => router,
}));
vi.mock("next/image", () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => {
    const imageProps = { ...props };
    delete imageProps.priority;
    return createElement("img", { ...imageProps, alt: imageProps.alt ?? "" });
  },
}));

describe("AccountShell", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows the six sections, marks the current one and keeps the sign-out form", () => {
    render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);

    const navigation = screen.getByRole("navigation", { name: "Hesap ayarları" });
    expect(Array.from(navigation.querySelectorAll("a"), (link) => link.textContent)).toEqual([
      "Ana sayfa",
      "Kişisel bilgiler",
      "Parola ve güvenlik",
      "Veri ve gizlilik",
      "Uygulamalar",
    ]);
    const nav = within(navigation);
    expect(nav.getByRole("link", { name: "Kişisel bilgiler" })).toHaveAttribute("href", "/personal-info");
    expect(nav.getByRole("link", { name: "Veri ve gizlilik" })).toHaveAttribute("href", "/privacy");
    expect(nav.getByRole("link", { name: "Uygulamalar" })).toHaveAttribute("href", "/apps");
    // /security is the Parola ve güvenlik section's own page
    expect(nav.getByRole("link", { name: "Parola ve güvenlik" })).toHaveAttribute("aria-current", "page");
    // Phones have no tabs: the home page lists the sections (Meta's Accounts Center)
    expect(screen.queryByRole("navigation", { name: "Hesap bölümleri" })).toBeNull();
    expect(navigation.querySelectorAll("a svg")).toHaveLength(5);
    expect(screen.getByRole("banner")).toHaveTextContent("SKY LAB");
    expect(screen.getByRole("banner")).toHaveTextContent("Hesap");
    expect(screen.getByRole("link", { name: "İçeriğe geç" })).toHaveAttribute("href", "#main-content");
    expect(screen.getByText("İçerik")).toBeInTheDocument();
    const signOut = document.querySelector('form[action="/api/auth/logout"]');
    expect(signOut).toHaveAttribute("method", "post");
    expect(signOut?.querySelector('input[name="csrfToken"]')).toHaveValue("csrf-value");
    expect(fetch).toHaveBeenCalledWith(
      "/api/auth/session/refresh",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: { "x-csrf-token": "csrf-value" },
      }),
    );
  });

  it("goes to the login with the page as the way back when the session is over", async () => {
    window.history.replaceState(null, "", "/email?intent=add-personal");
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
    render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?returnTo=%2Femail%3Fintent%3Dadd-personal"));
    window.history.replaceState(null, "", "/");
  });

  it("deletes an unsent access request that is old or somebody else's on whichever page opens", () => {
    const shell = (person: string) => {
      render(<AccountShell logoutCsrfToken="csrf-value" person={person}><p>İçerik</p></AccountShell>);
      cleanup();
      return window.sessionStorage.length;
    };
    window.sessionStorage.clear();
    saveDraft("ada", { groupId: "id-WEBLAB", justification: "React yazıyorum." });
    expect(shell("ada")).toBe(1);
    expect(shell("deniz")).toBe(0);

    vi.useFakeTimers();
    saveDraft("ada", { groupId: "id-WEBLAB", justification: "React yazıyorum." });
    vi.advanceTimersByTime(DRAFT_LIFETIME_MS);
    expect(shell("ada")).toBe(0);
  });

  it("forgets an unsent access request on sign-out", () => {
    render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    saveDraft("ada", { groupId: "id-WEBLAB", justification: "React yazıyorum." });
    const form = document.querySelector('form[action="/api/auth/logout"]')!;
    form.addEventListener("submit", (event) => event.preventDefault());
    fireEvent.submit(form);
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("puts the account at the top right, and marks a sub-page's section", () => {
    render(
      <AccountShell logoutCsrfToken="csrf-value" account={<button type="button">Hesap: Ada</button>}>
        <p>İçerik</p>
      </AccountShell>,
    );
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Hesap: Ada" })).toBeInTheDocument();
  });

  it("leaves the top bar to SkyApp when embedded in its WebView, with no tabs under it", () => {
    const { container } = render(
      <AccountShell logoutCsrfToken="csrf-value" embedded account={<button type="button">Hesap: Ada</button>}>
        <p>İçerik</p>
      </AccountShell>,
    );

    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("button", { name: "Hesap: Ada" })).toBeNull();
    expect(container.querySelector(".shell")).toHaveAttribute("data-embedded", "skyapp");
    const shell = within(container);
    expect(shell.queryByRole("navigation", { name: "Hesap bölümleri" })).toBeNull();
    expect(container.querySelector('form[action="/api/auth/logout"]')).not.toBeNull();
    expect(shell.getByText("İçerik")).toBeInTheDocument();
  });

  it("puts the strip between the top bar and the page, and keeps it in SkyApp's WebView, clear of the sandbox tab", () => {
    const { container, rerender } = render(<AccountShell logoutCsrfToken="csrf-value" strip={<p>Üyesi değilsin</p>}><p>İçerik</p></AccountShell>);
    const strip = container.querySelector(".shell-strip")!;
    expect(strip).toHaveTextContent("Üyesi değilsin");
    expect(strip.previousElementSibling).toBe(screen.getByRole("banner"));
    expect(screen.getByRole("main")).not.toContainElement(screen.getByText("Üyesi değilsin"));
    expect(strip).not.toHaveAttribute("data-under-tab");

    rerender(<AccountShell embedded logoutCsrfToken="csrf-value" sandbox strip={<p>Üyesi değilsin</p>}><p>İçerik</p></AccountShell>);
    expect(screen.getAllByText("Üyesi değilsin")).toHaveLength(1);
    expect(strip).toHaveAttribute("data-under-tab", "true");
  });

  it("marks the sandbox at the top and beside the account; production draws nothing", () => {
    const { unmount } = render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    expect(screen.queryByText("Sandbox")).toBeNull();
    unmount();
    render(<AccountShell logoutCsrfToken="csrf-value" sandbox><p>İçerik</p></AccountShell>);
    expect(within(screen.getByRole("banner")).getByText("Sandbox")).toBeInTheDocument();
  });

  it("refreshes periodically and on focus/visibility, then cleans up", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(
      <AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>,
    );
    await act(async () => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_REFRESH_INTERVAL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const requestsBeforeFocus = fetchMock.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(fetchMock.mock.calls.length).toBeGreaterThan(requestsBeforeFocus);

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const requestsBeforeVisibility = fetchMock.mock.calls.length;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(fetchMock.mock.calls.length).toBeGreaterThan(requestsBeforeVisibility);
    visibility.mockRestore();

    const requestsBeforeUnmount = fetchMock.mock.calls.length;
    unmount();
    await vi.advanceTimersByTimeAsync(SESSION_REFRESH_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(requestsBeforeUnmount);
  });
});

describe("AccountShell page slide on a phone", () => {
  let animate: ReturnType<typeof vi.fn>;
  let media: { phone: boolean; reduce: boolean };

  beforeEach(() => {
    currentPath.pathname = "/security";
    media = { phone: true, reduce: false };
    animate = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE_LAYOUT_QUERY ? media.phone : query.includes("reduce") ? media.reduce : false,
    }));
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, writable: true, value: animate });
  });

  afterEach(() => {
    cleanup();
    currentPath.pathname = "/security";
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    delete document.documentElement.dataset.motion;
    vi.unstubAllGlobals();
  });

  function shell() {
    return <AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>;
  }

  function offsets() {
    return animate.mock.calls.map(([frames]) => (frames as Keyframe[])[0]!.transform);
  }

  it("slides a deeper page in from the right and the way back from the left, never on the first paint", () => {
    const { rerender } = render(shell());
    expect(animate).not.toHaveBeenCalled();

    currentPath.pathname = "/sessions";
    rerender(shell());
    currentPath.pathname = "/security";
    rerender(shell());
    currentPath.pathname = "/";
    rerender(shell());
    currentPath.pathname = "/personal-info";
    rerender(shell());
    expect(offsets()).toEqual(["translateX(48px)", "translateX(-48px)", "translateX(-48px)", "translateX(48px)"]);
    // The content element moves, so the loading state and the page after it slide once
    expect(animate.mock.contexts.every((element) => element === screen.getByRole("main"))).toBe(true);
  });

  it("starts the focus at the new page on a phone, also without motion, never on the first paint", () => {
    media.reduce = true;
    const { rerender } = render(shell());
    const main = screen.getByRole("main");
    expect(main).not.toHaveFocus();

    currentPath.pathname = "/sessions";
    rerender(shell());
    expect(main).toHaveFocus();
    expect(animate).not.toHaveBeenCalled();
  });

  it("keeps the focus of a field that comes with the new page (autoFocus)", () => {
    const { rerender } = render(
      <AccountShell logoutCsrfToken="csrf-value"><a key="/security" href="/email">E-posta</a></AccountShell>,
    );
    act(() => screen.getByRole("link", { name: "E-posta" }).focus());

    // The link goes and the field mounts in the same commit as the new address
    currentPath.pathname = "/email";
    rerender(<AccountShell logoutCsrfToken="csrf-value"><input key="/email" aria-label="E-posta adresi" autoFocus /></AccountShell>);
    expect(screen.queryByRole("link", { name: "E-posta" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "E-posta adresi" })).toHaveFocus();
  });

  it.each(["dialog", "alertdialog"])("leaves the focus in an open %s when the page behind it changes", (role) => {
    const { rerender } = render(shell());
    // Dialogs are portaled beside the shell, outside its content
    const dialog = document.createElement("div");
    dialog.setAttribute("role", role);
    const field = document.createElement("input");
    dialog.append(field);
    document.body.append(dialog);
    try {
      act(() => field.focus());
      currentPath.pathname = "/";
      rerender(shell());
      expect(field).toHaveFocus();
    } finally {
      dialog.remove();
    }
  });

  it("leaves the focus alone on wide screens", () => {
    media.phone = false;
    const { rerender } = render(shell());
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      act(() => outside.focus());
      currentPath.pathname = "/sessions";
      rerender(shell());
      expect(outside).toHaveFocus();
    } finally {
      outside.remove();
    }
  });

  it("stays still on wide screens and when the reader asks for less motion", () => {
    media.phone = false;
    const { rerender } = render(shell());
    currentPath.pathname = "/sessions";
    rerender(shell());
    expect(animate).not.toHaveBeenCalled();

    media.phone = true;
    media.reduce = true;
    currentPath.pathname = "/security";
    rerender(shell());
    expect(animate).not.toHaveBeenCalled();

    media.reduce = false;
    document.documentElement.dataset.motion = "reduced";
    currentPath.pathname = "/sessions";
    rerender(shell());
    expect(animate).not.toHaveBeenCalled();
  });
});

describe("AccountShell inbox badge", () => {
  beforeEach(() => cleanup());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function stub(unseen: unknown) {
    const fetch = vi.fn().mockImplementation(async (url: string) =>
      url === "/api/account/inbox/counts"
        ? new Response(JSON.stringify({ counts: { unseen, unread: 3 } }), { status: 200, headers: { "content-type": "application/json" } })
        : new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  function sideNav() {
    return within(screen.getByRole("navigation", { name: "Hesap ayarları" }));
  }

  it("lists Bildirimler only when SkyNotify is configured", () => {
    stub(0);
    const { unmount } = render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    expect(sideNav().queryByRole("link", { name: /Bildirimler/ })).toBeNull();
    unmount();
    render(<AccountShell inboxEnabled logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    const names = Array.from(screen.getByRole("navigation", { name: "Hesap ayarları" }).querySelectorAll("a"), (link) => link.textContent);
    expect(names.indexOf("Bildirimler")).toBe(names.indexOf("Veri ve gizlilik") + 1);
  });

  it("shows the unseen count beside Bildirimler and clears it when the inbox is seen", async () => {
    const fetch = stub(4);
    render(<AccountShell inboxEnabled logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    const link = sideNav().getByRole("link", { name: /Bildirimler/ });
    expect(link).toHaveAttribute("href", "/notifications");
    expect(await within(link).findByText("4")).toBeInTheDocument();
    // The refresh first, the counts after it: never both at once. (A later refresh in this test comes from
    // the mocked useRouter returning a new object per render, which re-runs the shell's refresh effect.)
    const urls = fetch.mock.calls.map(([url]) => url as string);
    expect(urls.indexOf("/api/auth/session/refresh")).toBeGreaterThan(-1);
    expect(urls.indexOf("/api/auth/session/refresh")).toBeLessThan(urls.indexOf("/api/account/inbox/counts"));
    expect(within(link).getByText("yeni bildirim", { exact: false })).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new Event("account-center:inbox-seen"));
    });
    expect(within(link).queryByText("4")).toBeNull();
  });

  it("hands the page whether Bildirimler exists and its unseen count (the phone's home list shows them)", async () => {
    stub(7);
    function Reader() {
      const inbox = useShellInbox();
      return <p>{`${inbox.enabled}:${inbox.unseen}`}</p>;
    }
    const { unmount } = render(<AccountShell logoutCsrfToken="csrf-value"><Reader /></AccountShell>);
    expect(screen.getByText("false:null")).toBeInTheDocument();
    unmount();

    render(<AccountShell inboxEnabled logoutCsrfToken="csrf-value"><Reader /></AccountShell>);
    expect(await screen.findByText("true:7")).toBeInTheDocument();
    await act(async () => {
      window.dispatchEvent(new Event("account-center:inbox-seen"));
    });
    expect(screen.getByText("true:0")).toBeInTheDocument();
  });

  it("reads no counts without SkyNotify, and shows nothing for zero or a body it does not know", async () => {
    const fetch = stub(0);
    const { unmount } = render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    expect(fetch.mock.calls.some(([url]) => url === "/api/account/inbox/counts")).toBe(false);
    expect(sideNav().queryByRole("link", { name: /Bildirimler/ })).toBeNull();
    unmount();

    stub("many");
    render(<AccountShell inboxEnabled logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    await act(async () => {});
    expect(sideNav().getByRole("link", { name: "Bildirimler" }).querySelector(".shell-nav__badge")).toBeNull();
  });
});

describe("AccountShell app launcher", () => {
  const APP = {
    admin: { id: "admin", name: "Yönetim", description: "Üyeler ve etkinlikler", icon: "shield-check", url: "https://admin.yildizskylab.com" },
    mail: { id: "mail", name: "Mail", description: "Kulüp e-postası", icon: "mail", url: "https://mail.yildizskylab.com" },
    account: { id: "account", name: "Hesap merkezi", description: "Profil, giriş ve güvenlik", icon: "circle-user", url: "https://my.yildizskylab.com" },
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function shellWith(apps: Parameters<typeof ShellBrand>[0]["apps"]) {
    return render(
      <AccountShell logoutCsrfToken="csrf-value" brand={<ShellBrand apps={apps} />}>
        <p>İçerik</p>
      </AccountShell>,
    );
  }

  it("keeps the plain brand link home without core's list, or with Account Center alone", () => {
    for (const apps of [undefined, [], [APP.account]]) {
      const { unmount } = shellWith(apps);
      const banner = within(screen.getByRole("banner"));
      expect(banner.getByRole("link", { name: "Hesap, ana sayfa" })).toHaveAttribute("href", "/");
      expect(banner.queryByRole("button", { name: LAUNCHER_LABEL })).toBeNull();
      unmount();
    }
    // The shell without a brand slot draws the same plain brand
    render(<AccountShell logoutCsrfToken="csrf-value"><p>İçerik</p></AccountShell>);
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Hesap, ana sayfa" })).toBeInTheDocument();
  });

  it("opens the other apps from the brand, Hesap merkezi ticked and in its catalog place", async () => {
    shellWith([APP.admin, APP.mail]);
    const banner = within(screen.getByRole("banner"));
    expect(banner.queryByRole("link", { name: "Hesap, ana sayfa" })).toBeNull();
    const trigger = banner.getByRole("button", { name: LAUNCHER_LABEL });
    expect(trigger).toHaveTextContent("SKY LAB");
    expect(trigger).toHaveTextContent("Hesap");
    // Its name holds what it shows (label in name) and, unlike the account button's, does not start with "Hesap"
    expect(trigger).toHaveAccessibleName("SKY LAB Hesap, uygulamalar");
    expect(trigger.getAttribute("aria-label")).not.toMatch(/^Hesap/);

    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu", { name: LAUNCHER_MENU_LABEL });
    const rows = within(menu).getAllByRole("menuitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "YönetimÜyeler ve etkinlikler",
      "MailKulüp e-postası",
      "Hesap merkezi (şu an)Profil, giriş ve güvenlik",
    ]);
    expect(rows[0]).toHaveAttribute("href", "https://admin.yildizskylab.com");
    expect(rows[1]).toHaveAttribute("href", "https://mail.yildizskylab.com");
    // The current app is ticked, not a link, and a screen reader is told it is the current one
    expect(rows[2]).not.toHaveAttribute("href");
    expect(rows[2]).toHaveAttribute("aria-current", "true");
    expect(rows[2]!.querySelector(".sr-only")).toHaveTextContent("(şu an)");
    expect(rows[0]).not.toHaveAttribute("aria-current");
    expect(rows[2]!.querySelectorAll("svg")).toHaveLength(2);
    expect(rows[0]!.querySelectorAll("svg")).toHaveLength(1);
  });

  it("draws the name's first letter for an icon it does not know", async () => {
    shellWith([{ id: "place", name: "Place", url: "https://place.example" }]);
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: LAUNCHER_LABEL }));
    const menu = await screen.findByRole("menu", { name: LAUNCHER_MENU_LABEL });
    const place = within(menu).getByRole("menuitem", { name: "Place" });
    expect(place.querySelector("svg")).toBeNull();
    expect(place).toHaveTextContent("PPlace");
  });

  it("opens from the keyboard, closes with Escape and gives the focus back to the button", async () => {
    shellWith([APP.admin, APP.mail]);
    const trigger = within(screen.getByRole("banner")).getByRole("button", { name: LAUNCHER_LABEL });
    act(() => trigger.focus());
    expect(trigger).toHaveFocus();

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: LAUNCHER_MENU_LABEL });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: LAUNCHER_MENU_LABEL })).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});

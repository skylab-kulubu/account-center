import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppsPage from "@/app/(account)/apps/page";
import { loadShellApps } from "@/server/account-shell/apps";
import type { ShellApp } from "@/lib/shell-apps";

const state = vi.hoisted(() => ({ apps: [] as ShellApp[], embed: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "__Host-sky-account-embed" && state.embed ? { value: state.embed } : undefined),
  }),
}));

vi.mock("@/server/account-shell/apps", () => ({ loadShellApps: vi.fn(async () => state.apps) }));
vi.mock("@/server/permissions/page-data", () => ({ loadPermissions: vi.fn(async () => ({ ok: false })) }));
vi.mock("@/server/app-preferences/page-data", () => ({
  loadAppPreferencesPage: vi.fn(async () => ({ summary: { status: "ready", items: [] }, csrfToken: "csrf" })),
}));

const APP = {
  admin: { id: "admin", name: "Yönetim", description: "Üyeler ve etkinlikler", icon: "shield-check", url: "https://admin.yildizskylab.com" },
  mail: { id: "mail", name: "Mail", description: "Kulüp e-postası", icon: "mail", url: "https://mail.yildizskylab.com" },
  account: { id: "account", name: "Hesap merkezi", description: "Profil, giriş ve güvenlik", icon: "circle-user", url: "https://my.yildizskylab.com" },
};

describe("Uygulamalar page", () => {
  afterEach(() => {
    cleanup();
    state.apps = [];
    state.embed = undefined;
    vi.mocked(loadShellApps).mockClear();
  });

  it("opens every other app the person may open, as Microsoft My Apps", async () => {
    state.apps = [APP.admin, APP.mail, APP.account];
    render(await AppsPage());
    const card = screen.getByRole("region", { name: "Uygulamaları aç" });
    const links = within(card).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Yönetim", "https://admin.yildizskylab.com"],
      ["Mail", "https://mail.yildizskylab.com"],
    ]);
    expect(links[0]).toHaveAccessibleDescription("Üyeler ve etkinlikler");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[0]).toHaveAttribute("rel", "noreferrer");
    // The card comes first, the permissions and settings after it as before
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Uygulamaları aç",
      "Yetkiler",
    ]);
    expect(screen.getByRole("link", { name: "Uygulama ayarları" })).toHaveAttribute("href", "/app-preferences");
  });

  it("leaves the card out without core's list or with Account Center alone", async () => {
    for (const apps of [[], [APP.account]]) {
      state.apps = apps;
      const { unmount } = render(await AppsPage());
      expect(screen.queryByRole("region", { name: "Uygulamaları aç" })).toBeNull();
      expect(screen.getByRole("region", { name: "Yetkiler" })).toBeInTheDocument();
      unmount();
    }
  });

  it("leaves the card out inside SkyApp's WebView, and does not ask core", async () => {
    state.apps = [APP.admin, APP.mail, APP.account];
    state.embed = "skyapp";
    render(await AppsPage());
    expect(screen.queryByRole("region", { name: "Uygulamaları aç" })).toBeNull();
    expect(screen.getByRole("region", { name: "Yetkiler" })).toBeInTheDocument();
    expect(loadShellApps).not.toHaveBeenCalled();
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, expectTypeOf, it } from "vitest";
import nextConfig from "../../next.config";
import { AccountPageHeader } from "@/components/settings";
import {
  ACCOUNT_CENTER_TITLE,
  accountRoute,
  accountRouteDepth,
  accountRoutes,
  accountSections,
  matchAccountRoute,
} from "@/config/account-routes";

describe("account route metadata", () => {
  it("defines every live page once, grouped under its section", () => {
    expect(accountRoutes.map(({ href }) => href)).toEqual([
      "/",
      "/davetler",
      "/personal-info",
      "/identity",
      "/email",
      "/club-profile",
      "/security",
      "/sessions",
      "/privacy",
      "/communication-preferences",
      "/delete-account",
      "/notifications",
      "/apps",
      "/permissions",
      "/app-preferences",
    ]);
    expect(new Set(accountRoutes.map(({ href }) => href)).size).toBe(accountRoutes.length);
  });

  it("has the six sections of Google Account, each with its own page", () => {
    expect(accountSections.map(({ href, label }) => [href, label])).toEqual([
      ["/", "Ana sayfa"],
      ["/personal-info", "Kişisel bilgiler"],
      ["/security", "Parola ve güvenlik"],
      ["/privacy", "Veri ve gizlilik"],
      ["/notifications", "Bildirimler"],
      ["/apps", "Uygulamalar"],
    ]);
    for (const { href } of accountSections) expect(accountRoute(href).section).toBe(href);
    // Off the menu: the mail and the overview link it, and its back arrow leads home
    expect(accountRoute("/davetler").section).toBe("/");
    expect(accountRoute("/identity").section).toBe("/personal-info");
    expect(accountRoute("/email").section).toBe("/personal-info");
    expect(accountRoute("/club-profile").section).toBe("/personal-info");
    expect(accountRoute("/sessions").section).toBe("/security");
    expect(accountRoute("/communication-preferences").section).toBe("/privacy");
    expect(accountRoute("/delete-account").section).toBe("/privacy");
    expect(accountRoute("/permissions").section).toBe("/apps");
    expect(accountRoute("/app-preferences").section).toBe("/apps");
  });

  it("keeps exact page lookup inside the AccountRoutePath domain", () => {
    expect(accountRoute("/security").href).toBe("/security");
    expectTypeOf(accountRoute).parameter(0).toEqualTypeOf<
      | "/"
      | "/davetler"
      | "/personal-info"
      | "/identity"
      | "/email"
      | "/club-profile"
      | "/security"
      | "/sessions"
      | "/privacy"
      | "/communication-preferences"
      | "/delete-account"
      | "/notifications"
      | "/apps"
      | "/permissions"
      | "/app-preferences"
    >();
  });

  it("matches dynamic paths only on an exact route segment boundary", () => {
    expect(matchAccountRoute("/security")).toBe(accountRoute("/security"));
    expect(matchAccountRoute("/security/")).toBe(accountRoute("/security"));
    expect(matchAccountRoute("/security/result")).toBe(accountRoute("/security"));
    expect(matchAccountRoute("/club-profile")).toBe(accountRoute("/club-profile"));
    expect(matchAccountRoute("/communication-preferences")).toBe(accountRoute("/communication-preferences"));
    expect(matchAccountRoute("/app-preferences")).toBe(accountRoute("/app-preferences"));
    expect(matchAccountRoute("/notifications")).toBe(accountRoute("/notifications"));
    expect(matchAccountRoute("/identity")).toBe(accountRoute("/identity"));
    expect(matchAccountRoute("/identity-card")).toBeNull();
    expect(matchAccountRoute("/email")).toBe(accountRoute("/email"));
    expect(matchAccountRoute("/emails")).toBeNull();
    expect(matchAccountRoute("/personal-information")).toBeNull();
    expect(matchAccountRoute("/club-profile-picture")).toBeNull();
    expect(matchAccountRoute("/security-center")).toBeNull();
    expect(matchAccountRoute("/unknown")).toBeNull();
    expect(matchAccountRoute("/overview")).toBeNull();
  });

  it("knows how deep each page sits in a phone's drill-down: home list, section, page under a section", () => {
    expect(accountRouteDepth("/")).toBe(0);
    for (const { href } of accountSections.filter(({ href }) => href !== "/")) expect(accountRouteDepth(href)).toBe(1);
    for (const { href } of accountRoutes.filter(({ href, section }) => href !== section)) expect(accountRouteDepth(href)).toBe(2);
    expect(accountRouteDepth("/security/result")).toBe(1);
    // A page the menu does not know is not deeper than a section
    expect(accountRouteDepth("/unknown")).toBe(1);
  });

  it("redirects the retired addresses, and no others, to their pages permanently", async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toEqual([
      { source: "/personal-information", destination: "/identity", permanent: true },
      { source: "/izinler", destination: "/permissions", permanent: true },
      { source: "/guvenlik", destination: "/security", permanent: true },
    ]);
    for (const { destination } of redirects) expect(matchAccountRoute(destination)).not.toBeNull();
  });

  it("titles a page from its metadata and links a sub-page back to its section, with no description", () => {
    const { container, unmount } = render(<AccountPageHeader route={accountRoute("/identity")} />);
    expect(screen.getByRole("heading", { level: 1, name: "Kimlik" })).toBeInTheDocument();
    const back = screen.getByRole("link", { name: "Geri: Kişisel bilgiler" });
    expect(back).toHaveAttribute("href", "/personal-info");
    // On every screen: a phone draws the arrow alone, the name ("Geri: …") stays for screen readers
    expect(back).not.toHaveAttribute("data-phone-only");
    expect(back.querySelector(".page-header__back-arrow")).not.toBeNull();
    expect(back.querySelector(".page-header__back-label")).toHaveTextContent("Kişisel bilgiler");
    expect(container.querySelector("p")).toBeNull();
    unmount();

    // A section's page leads back to the home list on a phone only (wide screens have the side menu)
    const section = render(<AccountPageHeader route={accountRoute("/security")} />);
    expect(screen.getByRole("heading", { level: 1, name: "Parola ve güvenlik" })).toBeInTheDocument();
    const home = screen.getByRole("link", { name: `Geri: ${ACCOUNT_CENTER_TITLE}` });
    expect(home).toHaveAttribute("href", "/");
    expect(home).toHaveAttribute("data-phone-only");
    section.unmount();

    render(<AccountPageHeader route={accountRoute("/")} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

import {
  Bell,
  House,
  IdCard,
  LayoutGrid,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Account Center's pages. Six sections, as in Google Account (Ana sayfa, Kişisel bilgiler,
 * Parola ve güvenlik (named as in Meta's Accounts Center), Veri ve gizlilik, Bildirimler,
 * Uygulamalar); each section has its own page and may hold sub-pages. Sub-pages keep the
 * addresses they always had (`/identity`, `/email`, …), so every existing link, mail and the YTÜ
 * and Sudo mode returns land where they did; only the menu places them under their section.
 */
export type AccountRoutePath =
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
  | "/app-preferences";

export type AccountSectionPath = "/" | "/personal-info" | "/security" | "/privacy" | "/notifications" | "/apps";

export type AccountRoute = Readonly<{
  href: AccountRoutePath;
  /** The section the page belongs to; a section's own page names itself. */
  section: AccountSectionPath;
  documentTitle: string;
  title: string;
  tone?: "default" | "danger";
}>;

export type AccountSection = Readonly<{
  href: AccountSectionPath;
  label: string;
  icon: LucideIcon;
}>;

export const accountSections = [
  { href: "/", label: "Ana sayfa", icon: House },
  { href: "/personal-info", label: "Kişisel bilgiler", icon: IdCard },
  { href: "/security", label: "Parola ve güvenlik", icon: ShieldCheck },
  { href: "/privacy", label: "Veri ve gizlilik", icon: SlidersHorizontal },
  { href: "/notifications", label: "Bildirimler", icon: Bell },
  { href: "/apps", label: "Uygulamalar", icon: LayoutGrid },
] as const satisfies readonly AccountSection[];

export const accountRoutes = [
  { href: "/", section: "/", documentTitle: "Ana sayfa", title: "Ana sayfa" },
  // Linked by the invitation mail and by Ana sayfa while an invitation waits; not in the menu.
  { href: "/davetler", section: "/", documentTitle: "Ekip davetleri", title: "Ekip davetleri" },
  { href: "/personal-info", section: "/personal-info", documentTitle: "Kişisel bilgiler", title: "Kişisel bilgiler" },
  { href: "/identity", section: "/personal-info", documentTitle: "Kimlik", title: "Kimlik" },
  { href: "/email", section: "/personal-info", documentTitle: "E-posta", title: "E-posta" },
  { href: "/club-profile", section: "/personal-info", documentTitle: "Kulüp profili", title: "Kulüp profili" },
  { href: "/security", section: "/security", documentTitle: "Parola ve güvenlik", title: "Parola ve güvenlik" },
  { href: "/sessions", section: "/security", documentTitle: "Cihazlar", title: "Cihazlar" },
  { href: "/privacy", section: "/privacy", documentTitle: "Veri ve gizlilik", title: "Veri ve gizlilik" },
  {
    href: "/communication-preferences",
    section: "/privacy",
    documentTitle: "İletişim tercihleri",
    title: "İletişim tercihleri",
  },
  { href: "/delete-account", section: "/privacy", documentTitle: "Hesabı sil", title: "Hesabı sil", tone: "danger" },
  { href: "/notifications", section: "/notifications", documentTitle: "Bildirimler", title: "Bildirimler" },
  { href: "/apps", section: "/apps", documentTitle: "Uygulamalar", title: "Uygulamalar" },
  { href: "/permissions", section: "/apps", documentTitle: "Yetkiler", title: "Yetkiler" },
  { href: "/app-preferences", section: "/apps", documentTitle: "Uygulama ayarları", title: "Uygulama ayarları" },
] as const satisfies readonly AccountRoute[];

/** What the browser tab says for a page: its name and the product's. */
export function documentTitleOf(name: string): string {
  return `${name} | SKY LAB Hesap Merkezi`;
}

export function accountRoute(path: AccountRoutePath): AccountRoute {
  const route = accountRoutes.find(({ href }) => href === path);
  if (!route) {
    throw new Error(`Missing account route metadata for ${path}`);
  }
  return route;
}

export function accountSection(path: AccountSectionPath): AccountSection {
  return accountSections.find(({ href }) => href === path)!;
}

export function matchAccountRoute(pathname: string): AccountRoute | null {
  return accountRoutes.find(({ href }) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`),
  ) ?? null;
}

/**
 * What a phone calls the home page: the title of the list every section opens from, and the name
 * of the way back to it.
 */
export const ACCOUNT_CENTER_TITLE = "Hesap Merkezi";

/**
 * How deep a page sits in the phone's drill-down: 0 the home list, 1 a section, 2 a page under a
 * section. A page the menu does not know counts as a section. A move to a deeper page slides in
 * from the right, a move back from the left.
 */
export function accountRouteDepth(pathname: string): 0 | 1 | 2 {
  const route = matchAccountRoute(pathname);
  if (route?.href === "/") return 0;
  if (!route || route.section === route.href) return 1;
  return 2;
}

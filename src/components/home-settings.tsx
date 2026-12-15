"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useShellInbox } from "@/components/shell-inbox";
import { ACCOUNT_CENTER_TITLE, accountSections } from "@/config/account-routes";

/**
 * Ana sayfa's title on a phone, as Meta's Accounts Center opens: the name and one line on what it
 * holds. Wide screens title the page with the person's name (`Overview`), so there it is hidden,
 * or kept for screen readers alone (`onWide="screen-reader"`) where the page has no other title.
 */
export function HomeTitle({ onWide = "hidden" }: { onWide?: "hidden" | "screen-reader" }) {
  return (
    <header className="home-title" data-wide={onWide}>
      <h1>{ACCOUNT_CENTER_TITLE}</h1>
      <p>SKY LAB uygulamalarında kullandığın hesabın ayarları.</p>
    </header>
  );
}

/**
 * The sections as one grouped list, Meta's "Account settings" on a phone, where there is no side
 * menu: icon, name, a count when something waits, and the arrow; each row opens the section's
 * page. Parola ve güvenlik carries the open security advice, Bildirimler (only with SkyNotify) the unseen
 * count the shell reads. Hidden on wide screens, whose side menu lists the same sections.
 */
export function HomeSettingsList({ securityAdvice = 0 }: { securityAdvice?: number }) {
  const inbox = useShellInbox();
  const sections = accountSections.filter(({ href }) => href !== "/" && (href !== "/notifications" || inbox.enabled));
  return (
    <nav className="home-settings" aria-labelledby="home-settings-title" data-phone-only="">
      <h2 className="group-title" id="home-settings-title">Hesap ayarları</h2>
      <ul className="cell-group">
        {sections.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link className="cell" href={href}>
              <Icon className="cell__icon" aria-hidden="true" size={22} strokeWidth={1.8} />
              <span className="cell__title">{label}</span>
              {href === "/security" && securityAdvice > 0 ? (
                <span className="pill" data-tone="warning">{securityAdvice} öneri</span>
              ) : null}
              {href === "/notifications" && inbox.unseen ? (
                <span className="cell__badge">
                  {inbox.unseen > 99 ? "99+" : inbox.unseen}
                  <span className="sr-only"> yeni bildirim</span>
                </span>
              ) : null}
              <ChevronRight className="cell__chevron" aria-hidden="true" size={18} />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

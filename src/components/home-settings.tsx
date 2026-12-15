"use client";

import { Badge } from "@skylab-kulubu/skylcn-ui";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { useShellInbox } from "@/components/shell-inbox";
import { ACCOUNT_CENTER_TITLE, accountSections } from "@/config/account-routes";

/**
 * Ana sayfa's title on a phone, as Meta's Accounts Center opens. Wide screens title the page with
 * the person's name (`Overview`), so there it is hidden, or kept for screen readers alone
 * (`onWide="screen-reader"`) where the page has no other title.
 */
export function HomeTitle({ onWide = "hidden" }: { onWide?: "hidden" | "screen-reader" }) {
  return (
    <header className="home-title" data-wide={onWide}>
      <h1>{ACCOUNT_CENTER_TITLE}</h1>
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
    <nav aria-label="Hesap ayarları" data-phone-only="">
      <SettingsGroup title="Hesap ayarları">
        {sections.map(({ href, label, icon: Icon }) => (
          <SettingsRow
            badge={href === "/security" && securityAdvice > 0 ? (
              <Badge tone="warning">{securityAdvice} öneri</Badge>
            ) : href === "/notifications" && inbox.unseen ? (
              <Badge tone="brand">
                {inbox.unseen > 99 ? "99+" : inbox.unseen}
                <span className="sr-only"> yeni bildirim</span>
              </Badge>
            ) : undefined}
            href={href}
            icon={<Icon aria-hidden="true" strokeWidth={1.8} />}
            key={href}
            title={label}
          />
        ))}
      </SettingsGroup>
    </nav>
  );
}

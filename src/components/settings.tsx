import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { ACCOUNT_CENTER_TITLE, accountSection } from "@/config/account-routes";
import type { AccountRoute } from "@/config/account-routes";

/**
 * The page's title and the way back. A page under a section links back to its section on every
 * screen (Google Account's back link). A section's own page links back to the home list only on a
 * phone, where there is no side menu (Meta's Accounts Center); the link is hidden on wide screens.
 * On a phone the link is the arrow alone, a 44 px target; screen readers hear "Geri: <section>".
 */
export function AccountPageHeader({ route }: { route: AccountRoute }) {
  const parent = route.section !== route.href ? accountSection(route.section) : null;
  const back = parent
    ? { href: parent.href, label: parent.label, phoneOnly: false }
    : route.href !== "/" ? { href: "/", label: ACCOUNT_CENTER_TITLE, phoneOnly: true } : null;
  return (
    <header className="page-header">
      {back ? (
        <Link
          aria-label={`Geri: ${back.label}`}
          className="page-header__back"
          data-phone-only={back.phoneOnly || undefined}
          href={back.href}
        >
          <ChevronLeft className="page-header__back-chevron" aria-hidden="true" size={18} />
          <ArrowLeft className="page-header__back-arrow" aria-hidden="true" size={22} />
          <span className="page-header__back-label">{back.label}</span>
        </Link>
      ) : null}
      <h1>{route.title}</h1>
    </header>
  );
}

export function SettingsGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <div className="settings-section__heading">
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      <div className="settings-group">{children}</div>
    </section>
  );
}

type SettingsRowProps = {
  title: string;
  description?: string;
  icon?: ReactNode;
  href?: string;
  trailing?: ReactNode;
  tone?: "default" | "danger";
};

export function SettingsRow({ title, description, icon, href, trailing, tone = "default" }: SettingsRowProps) {
  const content = (
    <>
      {icon ? <span className="settings-row__icon">{icon}</span> : null}
      <span className="settings-row__copy">
        <strong>{title}</strong>
        {description ? <small>{description}</small> : null}
      </span>
      {trailing ? <div className="settings-row__trailing">{trailing}</div> : null}
      {!trailing && href ? <ChevronRight className="settings-row__chevron" aria-hidden="true" size={19} /> : null}
    </>
  );

  if (href) {
    return (
      <Link className="settings-row" data-has-trailing={trailing ? "" : undefined} data-tone={tone} href={href}>
        {content}
      </Link>
    );
  }

  return (
    <div className="settings-row" data-has-trailing={trailing ? "" : undefined} data-tone={tone}>
      {content}
    </div>
  );
}

export function StatusBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "positive" | "warning" }) {
  return <span className="status-badge" data-tone={tone}>{children}</span>;
}

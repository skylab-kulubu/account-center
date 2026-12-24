import { Check, Circle, CircleAlert, MonitorSmartphone } from "lucide-react";
import { Avatar, Badge } from "@skylab-kulubu/skylcn-ui";
import { HomeEmailDeliveryWarning } from "@/components/email-delivery-warning";
import { HomeSettingsList, HomeTitle } from "@/components/home-settings";
import { HomePrimaryEmailNudge } from "@/components/primary-email-nudge";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { HomeTeamInvitations } from "@/components/team-invitations";
import type { ReactNode } from "react";
import type { AccountRoutePath } from "@/config/account-routes";
import type { AccountOverview } from "@/server/keycloak-account/types";

/**
 * Ana sayfa. On wide screens as in Google Account's home: the person, the e-mail warnings and
 * nudge, the security status with the next step for anything missing, and a group of rows that
 * lead to each section. On a phone as Meta's Accounts Center opens: the title, the person's card, the
 * warnings, the sections as one list and the security status. Each layout's own parts carry
 * `data-wide-only` or `data-phone-only` (account.css hides the other).
 */

/** ok: tamam; advice: öneri (sayılır, uyarı rengiyle yazılır); neutral: isteğe bağlı (passkey varken doğrulama uygulaması). */
type SecurityCheck = { label: string; value: string; ok: boolean; neutral?: boolean; href: AccountRoutePath };

function securityChecks(overview: AccountOverview): SecurityCheck[] {
  const { authentication, profile } = overview;
  const personal = profile.attributes.personalEmail;
  return [
    { label: "Parola", value: authentication.passwordConfigured ? "Tanımlı" : "Yok", ok: authentication.passwordConfigured, href: "/security" },
    { label: "Passkey", value: authentication.passkeyCount > 0 ? `${authentication.passkeyCount} cihaz` : "Yok", ok: authentication.passkeyCount > 0, href: "/security" },
    {
      label: "Doğrulama uygulaması",
      value: authentication.otpConfigured ? "Açık" : authentication.passkeyCount > 0 ? "İsteğe bağlı" : "Yok",
      ok: authentication.otpConfigured || authentication.passkeyCount > 0,
      neutral: !authentication.otpConfigured && authentication.passkeyCount > 0,
      href: "/security",
    },
    { label: "Kişisel e-posta", value: personal ?? "Eklenmedi", ok: personal !== null, href: "/email" },
  ];
}

function openAdvice(checks: readonly SecurityCheck[]) {
  return checks.filter(({ ok }) => !ok).length;
}

function displayName(overview: AccountOverview) {
  const { firstName, lastName, username } = overview.profile;
  return [firstName, lastName].filter(Boolean).join(" ") || username || "SKY LAB hesabı";
}

/** `pictureUrl`: core's profile photo, the one the account menu shows; the initials while it loads or when it fails. */
function Person({ overview, pictureUrl }: { overview: AccountOverview; pictureUrl: string | null }) {
  const name = displayName(overview);
  const { email, username, emailVerified } = overview.profile;
  return (
    <section className="home-person" aria-labelledby="home-person-name" data-wide-only="">
      <Avatar className="size-21 text-3xl" name={name} email={email} src={pictureUrl} size="lg" />
      <div>
        <h1 id="home-person-name">{name}</h1>
        <p>
          {email ?? "Birincil e-posta yok"}
          {username ? <span> · @{username}</span> : null}
        </p>
        {!emailVerified ? <p className="text-warning!">E-posta doğrulanmadı</p> : null}
      </div>
    </section>
  );
}

/** The person on a phone, Meta's profile card: photo, name, e-mail and username, leading to Kişisel bilgiler. */
function ProfileCard({ overview, pictureUrl }: { overview: AccountOverview; pictureUrl: string | null }) {
  const name = displayName(overview);
  const { email, username, emailVerified } = overview.profile;
  return (
    <div data-phone-only="">
      <SettingsGroup>
        <SettingsRow
          detail={(
            <>
              {email ?? "Birincil e-posta yok"}
              {username ? <>{" "}<span className="block">@{username}</span></> : null}
              {!emailVerified ? <>{" "}<span className="block text-warning">E-posta doğrulanmadı</span></> : null}
            </>
          )}
          href="/personal-info"
          icon={<span aria-hidden="true" className="flex py-1"><Avatar email={email} name={name} size="lg" src={pictureUrl} /></span>}
          title={name}
        />
      </SettingsGroup>
    </div>
  );
}

function CheckState({ ok, neutral = false }: { ok: boolean; neutral?: boolean }) {
  const [Icon, label, tone] = neutral
    ? [Circle, "İsteğe bağlı", "text-subtle-foreground"] as const
    : ok ? [Check, "Tamam", "text-success"] as const : [CircleAlert, "Öneri", "text-warning"] as const;
  return (
    <span aria-label={label} className={tone} role="img">
      <Icon aria-hidden="true" className="size-5" strokeWidth={1.8} />
    </span>
  );
}

/** The security status, Google Account's Security Checkup in one group. */
function SecurityStatus({ overview }: { overview: AccountOverview }) {
  const checks = securityChecks(overview);
  const open = openAdvice(checks);
  return (
    <SettingsGroup
      // A phone says the count on the section's own row above
      action={open ? <span data-wide-only=""><Badge tone="warning">{open} öneri</Badge></span> : undefined}
      className="col-span-full"
      title="Güvenlik durumu"
    >
      {checks.map((check) => (
        <SettingsRow
          detail={check.ok ? check.value : <span className="text-warning">{check.value}</span>}
          href={check.href}
          icon={<CheckState ok={check.ok} neutral={check.neutral} />}
          key={check.label}
          title={check.label}
        />
      ))}
      <SettingsRow href="/sessions" icon={<MonitorSmartphone aria-hidden="true" />} title="Oturum açık cihazlar" />
    </SettingsGroup>
  );
}

/** The wide screen's shortcuts, one group per section; a phone has the list above instead. */
function Shortcuts({ overview, membership }: { overview: AccountOverview; membership: ReactNode }) {
  const { profile } = overview;
  return (
    <>
      <div data-wide-only="">
        <SettingsGroup title="Kişisel bilgiler">
          <SettingsRow detail={displayName(overview)} href="/identity" title="Ad" />
          <SettingsRow detail={profile.username ? `@${profile.username}` : "Yok"} href="/identity" title="Kullanıcı adı" />
          <SettingsRow detail={profile.email ?? "Yok"} href="/email" title="E-posta" />
        </SettingsGroup>
      </div>
      <div data-wide-only="">
        <SettingsGroup title="Kulüp profili">
          <SettingsRow detail={profile.attributes.skyNumber ?? "Yok"} href="/club-profile" title="SKY numarası" />
          <SettingsRow detail={profile.attributes.department ?? "Yok"} href="/club-profile" title="Bölüm" />
          {/* Last, so the rows over it do not move when it arrives */}
          {membership}
        </SettingsGroup>
      </div>
      <div data-wide-only="">
        <SettingsGroup title="Veri ve gizlilik">
          <SettingsRow href="/communication-preferences" title="İletişim tercihleri" />
          <SettingsRow href="/privacy" title="KVKK metinleri, hesabı silme" />
        </SettingsGroup>
      </div>
      <div data-wide-only="">
        <SettingsGroup title="Uygulamalar">
          <SettingsRow href="/permissions" title="Yetkiler" />
          <SettingsRow href="/app-preferences" title="Uygulama ayarları" />
        </SettingsGroup>
      </div>
    </>
  );
}

export function Overview({ overview, pictureUrl = null, membership = null }: {
  overview: AccountOverview;
  pictureUrl?: string | null;
  /** This year's membership row (`HomeMembership`), streamed in by the page. */
  membership?: ReactNode;
}) {
  return (
    <div className="home">
      <HomeTitle />
      <Person overview={overview} pictureUrl={pictureUrl} />
      <ProfileCard overview={overview} pictureUrl={pictureUrl} />
      <HomeTeamInvitations />
      <HomeEmailDeliveryWarning />
      <HomePrimaryEmailNudge />
      <HomeSettingsList securityAdvice={openAdvice(securityChecks(overview))} />
      <div className="home-grid">
        <SecurityStatus overview={overview} />
        <Shortcuts membership={membership} overview={overview} />
      </div>
    </div>
  );
}

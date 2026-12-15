import { AccountDataProblem } from "@/components/account-data-problem";
import { AccountPageHeader, SettingsGroup, SettingsRow } from "@/components/settings";
import { accountRoute } from "@/config/account-routes";
import { loadOverview } from "@/server/keycloak-account/page-data";

const route = accountRoute("/personal-info");

export const metadata = { title: route.documentTitle };

/**
 * Kişisel bilgiler: the identity, the e-mails and the club profile, each row leading to its page.
 * When the profile cannot be read the rows still lead there, without their values. The Club e-mail
 * (read-only, SkyMail gives it) has a row only when the person holds one.
 */
export default async function PersonalInfoPage() {
  const data = await loadOverview();
  const profile = data.ok ? data.value.profile : null;
  const name = profile ? [profile.firstName, profile.lastName].filter(Boolean).join(" ") || "Yok" : undefined;
  const school = profile?.attributes.schoolEmail ?? null;
  const value = (text: string | null | undefined, empty: string) => (profile ? text ?? empty : undefined);
  const primary = profile?.email ?? null;
  const held = [school, profile?.attributes.personalEmail, profile?.attributes.clubEmail];
  /** The Primary e-mail is said on its own row, not as the same address again. */
  const address = (text: string | null | undefined, empty: string) =>
    (text && text === primary ? `${text} · birincil` : value(text, empty));
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      {!data.ok ? <AccountDataProblem problem={data.problem} retryHref={route.href} /> : null}
      <SettingsGroup title="Kimlik">
        <SettingsRow detail={name} href="/identity" title="Ad" />
        <SettingsRow detail={value(profile?.username ? `@${profile.username}` : null, "Yok")} href="/identity" title="Kullanıcı adı" />
        <SettingsRow detail={profile ? (school ? "Bağlı" : "Bağlı değil") : undefined} href="/identity" title="YTÜ hesabı" />
      </SettingsGroup>
      <SettingsGroup title="E-posta">
        <SettingsRow detail={address(school, "Yok")} href="/email" title="Okul e-postası" />
        <SettingsRow detail={address(profile?.attributes.personalEmail, "Eklenmedi")} href="/email" title="Kişisel e-posta" />
        {profile?.attributes.clubEmail ? (
          <SettingsRow detail={address(profile.attributes.clubEmail, "Yok")} href="/email" title="Kulüp e-postası" />
        ) : null}
        {profile && !held.includes(primary) ? (
          <SettingsRow detail={primary ?? "Yok"} href="/email" title="Birincil e-posta" />
        ) : null}
      </SettingsGroup>
      <SettingsGroup title="Kulüp profili">
        <SettingsRow detail={value(profile?.attributes.skyNumber, "Yok")} href="/club-profile" title="SKY numarası" />
        <SettingsRow detail={value(profile?.attributes.department, "Yok")} href="/club-profile" title="Bölüm" />
        <SettingsRow href="/club-profile" title="Öğrenci kartı, fotoğraf, LinkedIn" />
      </SettingsGroup>
    </div>
  );
}

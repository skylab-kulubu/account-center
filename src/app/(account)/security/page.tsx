import { GraduationCap, MonitorSmartphone } from "lucide-react";
import { SecurityManager } from "@/components/security-manager";
import { AccountPageHeader, SettingsGroup, SettingsRow } from "@/components/settings";
import { accountRoute } from "@/config/account-routes";
import { loadOverview } from "@/server/keycloak-account/page-data";

const route = accountRoute("/security");

export const metadata = { title: route.documentTitle };

/**
 * Güvenlik, as on Google Account's Security page: the sign-in methods, the devices and the
 * linked accounts (the security status sits on Ana sayfa). The credential inventory and every
 * change run in the browser against `/api/account/security/*` behind Sudo mode, so the person never leaves `my.` for a password,
 * passkey or verification-app change. When the profile cannot be read, the linked account's state
 * is left out and the rest still shows.
 */
export default async function SecurityPage() {
  const overview = await loadOverview();
  const school = overview.ok ? overview.value.profile.attributes.schoolEmail : null;
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      <SecurityManager />
      <SettingsGroup>
        <SettingsRow href="/sessions" icon={<MonitorSmartphone aria-hidden="true" />} title="Oturum açık cihazlar" />
        <SettingsRow
          detail={overview.ok ? (school ? "Bağlı" : "Bağlı değil") : undefined}
          href="/identity"
          icon={<GraduationCap aria-hidden="true" />}
          title="YTÜ hesabı"
        />
      </SettingsGroup>
    </div>
  );
}

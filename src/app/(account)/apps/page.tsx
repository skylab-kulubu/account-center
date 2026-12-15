import { cookies } from "next/headers";
import { AccountPageHeader, SettingsGroup, SettingsRow } from "@/components/settings";
import { accountRoute } from "@/config/account-routes";
import { appPreferenceLabel } from "@/lib/app-preferences";
import { otherApps } from "@/lib/shell-apps";
import { loadShellApps } from "@/server/account-shell/apps";
import { EMBEDDED_APP_COOKIE } from "@/server/auth/http";
import { loadAppPreferencesPage } from "@/server/app-preferences/page-data";
import { loadPermissions } from "@/server/permissions/page-data";

const route = accountRoute("/apps");

export const metadata = { title: route.documentTitle };

function list(names: readonly string[], empty: string) {
  return names.length ? names.join(", ") : empty;
}

/**
 * Uygulamalar: the SKY LAB apps the person may open (as Microsoft My Apps; the same list as the
 * launcher in the top bar, core `GET /v1/users/me/shell`), what they may do in them, and the view
 * settings the apps keep. Without core's list, or with no other app, the "open" card is left out;
 * inside SkyApp's WebView too, which has no new tab to open them in (nor the top bar's launcher).
 */
export default async function AppsPage() {
  const embedded = (await cookies()).get(EMBEDDED_APP_COOKIE)?.value === "skyapp";
  const [permissions, preferences, shellApps] = await Promise.all([
    loadPermissions(),
    loadAppPreferencesPage(),
    embedded ? [] : loadShellApps(),
  ]);
  const openable = otherApps(shellApps);
  const view = permissions.ok ? permissions.value : null;
  const saved = preferences.summary.status === "ready" ? preferences.summary.items : null;
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      {openable.length ? (
        <SettingsGroup title="Uygulamaları aç">
          {openable.map((app) => (
            <SettingsRow detail={app.description} external href={app.url} key={app.id} title={app.name} />
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup title="Yetkiler">
        <SettingsRow
          detail={view ? list(view.teams.map(({ name }) => name), "Yok") : "Okunamadı"}
          href="/permissions"
          title="Ekipler"
        />
        <SettingsRow
          detail={view ? list(view.applications.map(({ name }) => name), "Yok") : "Okunamadı"}
          href="/permissions"
          title="Uygulama yetkileri"
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow
          detail={saved ? list(saved.map(({ app }) => appPreferenceLabel(app)), "Yok") : "Okunamadı"}
          href="/app-preferences"
          title="Uygulama ayarları"
        />
      </SettingsGroup>
    </div>
  );
}

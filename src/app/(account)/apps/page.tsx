import { cookies } from "next/headers";
import { SectionCard, SectionRow } from "@/components/section-card";
import { AccountPageHeader } from "@/components/settings";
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
        <SectionCard id="apps-open" title="Uygulamaları aç">
          {openable.map((app) => (
            <SectionRow key={app.id} href={app.url} label={app.name} value={app.description} external />
          ))}
        </SectionCard>
      ) : null}
      <SectionCard id="apps-permissions" title="Yetkiler">
        <SectionRow href="/permissions" label="Ekipler" value={view ? list(view.teams.map(({ name }) => name), "Yok") : "Okunamadı"} />
        <SectionRow
          href="/permissions"
          label="Uygulama yetkileri"
          value={view ? list(view.applications.map(({ name }) => name), "Yok") : "Okunamadı"}
        />
      </SectionCard>
      <SectionCard id="apps-preferences" title="Uygulama ayarları">
        <SectionRow
          href="/app-preferences"
          label="Kayıtlı ayarlar"
          value={saved ? list(saved.map(({ app }) => appPreferenceLabel(app)), "Yok") : "Okunamadı"}
        />
      </SectionCard>
    </div>
  );
}

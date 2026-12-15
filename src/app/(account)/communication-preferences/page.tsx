import { AtSign } from "lucide-react";
import { CommunicationPreferencesEditor } from "@/components/communication-preferences-editor";
import { CommunicationPreferencesNotice } from "@/components/communication-preferences-notice";
import { PromotionalConsentSection } from "@/components/promotional-consent";
import { accountRoute } from "@/config/account-routes";
import { preferenceFocus } from "@/lib/communication-preferences";
import { loadCommunicationPreferencesPage } from "@/server/communication-preferences/page-data";
import { AccountPageHeader, SettingsGroup, SettingsRow } from "@/components/settings";

const route = accountRoute("/communication-preferences");

export const metadata = { title: route.documentTitle };

export default async function CommunicationPreferencesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parameters = await searchParams;
  const focusCategory = preferenceFocus(parameters.kanal, parameters.kategori);
  const data = await loadCommunicationPreferencesPage();
  const state = data.preferences;

  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />

      {state.status === "ready" ? (
        <CommunicationPreferencesEditor csrfToken={data.csrfToken} focusCategory={focusCategory} initial={state.value} />
      ) : (
        <CommunicationPreferencesNotice focusCategory={focusCategory} problem={state.problem} />
      )}

      {data.promotional.status === "shown" ? (
        <PromotionalConsentSection
          csrfToken={data.csrfToken}
          initial={data.promotional.value}
          returnTo={route.href}
        />
      ) : null}

      <SettingsGroup footer="Mezun olunca okul adresin kapanır.">
        <SettingsRow
          detail={data.primaryEmail ? `Birincil adresin: ${data.primaryEmail}` : "Birincil adresin kullanılır."}
          href="/email"
          icon={<AtSign aria-hidden="true" />}
          title="E-posta ayarları"
        />
      </SettingsGroup>
    </div>
  );
}

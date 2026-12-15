import { FileText, Mail, Trash2 } from "lucide-react";
import { AccountPageHeader, SettingsGroup, SettingsRow } from "@/components/settings";
import { accountRoute } from "@/config/account-routes";
import { PRIVACY_NOTICE_URL } from "@/lib/communication-preferences";
import { CONSENT_TEXT_URL } from "@/lib/promotional-consent";

const route = accountRoute("/privacy");

export const metadata = { title: route.documentTitle };

/** Veri ve gizlilik: the mail the person receives, the published texts, and closing the account. */
export default function PrivacyPage() {
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      <SettingsGroup>
        <SettingsRow detail="Duyuru, haber, tanıtım" href="/communication-preferences" icon={<Mail aria-hidden="true" />} title="İletişim tercihleri" />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow external href={PRIVACY_NOTICE_URL} icon={<FileText aria-hidden="true" />} title="KVKK aydınlatma metni" />
        <SettingsRow external href={CONSENT_TEXT_URL} icon={<FileText aria-hidden="true" />} title="Açık rıza metni" />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow href="/delete-account" icon={<Trash2 aria-hidden="true" />} title="Hesabı sil" tone="danger" />
      </SettingsGroup>
    </div>
  );
}

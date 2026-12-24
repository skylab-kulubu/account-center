import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AccountDeletionConfirmation } from "@/components/account-deletion-confirmation";
import type { AccountDeletionError } from "@/components/account-deletion-confirmation";
import { accountRoute } from "@/config/account-routes";
import { ACCOUNT_DELETION_PROOF_COOKIE } from "@/server/auth/http";
import { getAuthServices } from "@/server/auth/services";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { loginRedirectPath } from "@/server/access-gate/login-redirect";
import { AccountPageHeader, SettingsGroup } from "@/components/settings";

const route = accountRoute("/delete-account");

export const metadata = { title: route.documentTitle };

const consequences = [
  "SKY LAB uygulamalarına erişimin hemen kapatılır.",
  "Açık oturumların ve giriş yöntemlerin geçersiz kılınır.",
  "Kişisel bilgilerin silinir ya da anonimleştirilir.",
  "Bilet, katılım ve verilmiş sertifika gibi zorunlu operasyon kayıtları kimliğinden ayrılarak korunabilir.",
];

export default async function DeleteAccountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const services = getAuthServices();
  const authorization = await currentAccountSession();
  if (authorization.status !== "active") redirect(await loginRedirectPath());
  const parameters = await searchParams;
  const deletionErrors: readonly AccountDeletionError[] = [
    "proof_expired",
    "confirmation_mismatch",
    "deletion_unavailable",
    "sudo_required",
    "sudo_rejected",
  ];
  const deletionError = deletionErrors.find((value) => value === parameters.deletionError);
  const proof = (await cookies()).get(ACCOUNT_DELETION_PROOF_COOKIE)?.value;
  const reauthenticated = typeof proof === "string" && /^[A-Za-z0-9_-]{43}$/.test(proof);
  const csrfToken = services.sessions.csrfToken(authorization.value.session.id);
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      <SettingsGroup title="Hesap silindiğinde">
        {consequences.map((item) => <li className="px-4 py-3.5 text-sm" key={item}>{item}</li>)}
      </SettingsGroup>
      <AccountDeletionConfirmation
        csrfToken={csrfToken}
        deletionError={deletionError}
        enabled={services.accountDeletion !== null}
        reauthenticated={reauthenticated}
      />
    </div>
  );
}

import { ShieldCheck } from "lucide-react";
import { Button, ErrorScenePage, Notice, TaskPage } from "@skylab-kulubu/skylcn-ui";
import { normalizeReturnTo } from "@/server/auth/oidc-flow";

export const metadata = { title: "Giriş yap" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parameters = await searchParams;
  const returnTo = normalizeReturnTo(
    typeof parameters.returnTo === "string" ? parameters.returnTo : undefined,
  );
  const loginUrl = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
  const hasError = parameters.error === "invalid_request" || parameters.error === "unavailable";
  const loggedOut = parameters.loggedOut === "1";
  const sessionEnded = parameters.sessionEnded === "1";

  // The account gate ended the session: the session scene, its button signs in again.
  if (sessionEnded && !hasError) {
    return <ErrorScenePage href={loginUrl} kind="sessionExpired" />;
  }

  return (
    <TaskPage
      actions={(
        <Button render={<a href={loginUrl} />} size="lg" variant="solid">
          SKY LAB ile giriş yap
        </Button>
      )}
      align="center"
      icon={ShieldCheck}
      title="Hesap Merkezi’ne giriş yap"
      tone="brand"
    >
      {hasError ? (
        <Notice tone="danger">Giriş tamamlanamadı. Yeniden dene.</Notice>
      ) : null}
      {loggedOut ? (
        <Notice tone="success">Çıkış yapıldı.</Notice>
      ) : null}
    </TaskPage>
  );
}

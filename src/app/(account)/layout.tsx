import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountMenu } from "@/components/account-menu";
import { AccountShell } from "@/components/account-shell";
import { MembershipProvider } from "@/components/membership-provider";
import { MembershipStrip } from "@/components/membership-strip";
import { ShellAccount } from "@/components/shell-account";
import { ShellBrand } from "@/components/shell-brand";
import { ShellLauncher } from "@/components/shell-launcher";
import { SudoProvider } from "@/components/sudo-provider";
import { isSandbox } from "@/lib/environment";
import { getAuthConfig } from "@/server/auth/config";
import { EMBEDDED_APP_COOKIE } from "@/server/auth/http";
import { getAuthServices } from "@/server/auth/services";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { loginRedirectPath } from "@/server/access-gate/login-redirect";
import { personKey } from "@/server/access-requests/person-key";

export default async function AccountLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const services = getAuthServices();
  const authorization = await currentAccountSession();
  if (authorization.status === "blocked") redirect("/api/auth/session/end");
  if (authorization.status === "unavailable") redirect("/api/auth/unavailable");
  if (authorization.status !== "active") redirect(await loginRedirectPath());
  const session = authorization.value;
  const embedded = (await cookies()).get(EMBEDDED_APP_COOKIE)?.value === "skyapp";
  const config = getAuthConfig();

  const shell = (
    <AccountShell
      logoutCsrfToken={services.sessions.csrfToken(session.session.id)}
      person={personKey(session.session.subject)}
      embedded={embedded}
      inboxEnabled={services.skynotifyInbox !== null}
      sandbox={isSandbox({ appUrl: config.appUrl, issuer: config.issuer })}
      strip={services.coreMembership ? <MembershipStrip /> : null}
      // The app launcher is read beside the page (core GET /v1/users/me/shell): the plain brand
      // at once, the other apps when core lists them
      brand={embedded ? null : (
        <Suspense fallback={<ShellBrand />}>
          <ShellLauncher />
        </Suspense>
      )}
      // The person's profile is read beside the page, not before it: the menu opens and signs
      // out at once, and shows the name and photo when they arrive
      account={embedded ? null : (
        <Suspense fallback={<AccountMenu identity={null} />}>
          <ShellAccount />
        </Suspense>
      )}
    >
      <SudoProvider>{children}</SudoProvider>
    </AccountShell>
  );
  return services.coreMembership ? <MembershipProvider>{shell}</MembershipProvider> : shell;
}

import { AccountDataProblem } from "@/components/account-data-problem";
import { HomeEmailDeliveryWarning } from "@/components/email-delivery-warning";
import { HomeSettingsList, HomeTitle } from "@/components/home-settings";
import { HomePrimaryEmailNudge } from "@/components/primary-email-nudge";
import { HomeTeamInvitations } from "@/components/team-invitations";
import { Overview } from "@/components/overview";
import { accountRoute } from "@/config/account-routes";
import { loadProfilePictureUrl } from "@/server/account-shell/identity";
import { loadOverview } from "@/server/keycloak-account/page-data";

const route = accountRoute("/");

export const metadata = { title: route.documentTitle };

export default async function OverviewPage() {
  // The photo comes from the same core read the account menu makes (shared per render).
  const [data, pictureUrl] = await Promise.all([loadOverview(), loadProfilePictureUrl()]);
  if (!data.ok) {
    // The sections stay reachable on a phone, where this list is the only menu
    return (
      <div className="page-stack">
        <HomeTitle onWide="screen-reader" />
        <AccountDataProblem problem={data.problem} retryHref="/" />
        <HomeTeamInvitations />
        <HomeEmailDeliveryWarning />
        <HomePrimaryEmailNudge />
        <HomeSettingsList />
      </div>
    );
  }
  return <Overview overview={data.value} pictureUrl={pictureUrl} />;
}

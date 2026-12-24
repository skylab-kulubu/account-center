import { AccessRequests } from "@/components/access-requests";
import { AccountDataProblem } from "@/components/account-data-problem";
import {
  ApplicationsSection,
  PrivilegeSection,
  TeamsSection,
  TechnicalDetails,
} from "@/components/permissions-view";
import { accountRoute } from "@/config/account-routes";
import { loadPermissions } from "@/server/permissions/page-data";
import { AccountPageHeader } from "@/components/settings";

const route = accountRoute("/permissions");

export const metadata = { title: route.documentTitle };

export default async function PermissionsPage() {
  const data = await loadPermissions();
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      {data.ok ? (
        <>
          <TeamsSection teams={data.value.teams} problem={data.teamsProblem} />
          <AccessRequests />
          <PrivilegeSection privileges={data.value.privileges} membership={data.value.membership} />
          <ApplicationsSection applications={data.value.applications} />
          <TechnicalDetails technical={data.value.technical} />
        </>
      ) : <AccountDataProblem problem={data.problem} retryHref="/permissions" />}
    </div>
  );
}

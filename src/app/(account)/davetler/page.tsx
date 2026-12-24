import { notFound } from "next/navigation";
import { AccountDataProblem } from "@/components/account-data-problem";
import { AccountPageHeader } from "@/components/settings";
import { TeamInvitations } from "@/components/team-invitations";
import { accountRoute } from "@/config/account-routes";
import { loadTeamInvitationsPage } from "@/server/team-invitations/page-data";

const route = accountRoute("/davetler");

export const metadata = { title: route.documentTitle };

export default async function TeamInvitationsPage() {
  const data = await loadTeamInvitationsPage();
  if (data.status === "off") notFound();
  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />
      {data.status === "ready"
        ? <TeamInvitations csrfToken={data.csrfToken} initial={data.items} />
        : <AccountDataProblem problem={data.problem} retryHref={route.href} />}
    </div>
  );
}

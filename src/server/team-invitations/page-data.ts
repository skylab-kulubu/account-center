import "server-only";

import { redirect } from "next/navigation";
import { TEAM_INVITATIONS_PATH } from "@/lib/team-invitations";
import type { TeamInvitation } from "@/lib/team-invitations";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { getAuthServices } from "@/server/auth/services";
import { CoreInvitationError } from "@/server/core/invitations-client";
import { toTeamInvitationProblem } from "@/server/team-invitations/problem";
import type { TeamInvitationProblem } from "@/server/team-invitations/problem";
import { teamInvitationsServiceFor } from "@/server/team-invitations/service";

export type TeamInvitationsPageData =
  /** Core serves no invitations (`TEAM_INVITATIONS` off, or no `CORE_API_URL`): the page is not there. */
  | { status: "off" }
  | { status: "ready"; items: TeamInvitation[]; csrfToken: string }
  | { status: "problem"; problem: TeamInvitationProblem };

/** The invitations waiting for the active session's person. */
export async function loadTeamInvitationsPage(): Promise<TeamInvitationsPageData> {
  const services = getAuthServices();
  const authorization = await currentAccountSession();
  if (authorization.status === "blocked") redirect("/api/auth/session/end");
  if (authorization.status === "unavailable") redirect("/api/auth/unavailable");
  if (authorization.status !== "active") redirect(`/login?returnTo=${encodeURIComponent(TEAM_INVITATIONS_PATH)}`);
  const session = authorization.value.session;
  const invitations = teamInvitationsServiceFor(services);
  if (!invitations) return { status: "off" };
  try {
    return { status: "ready", items: await invitations.list(session), csrfToken: services.sessions.csrfToken(session.id) };
  } catch (error) {
    if (error instanceof CoreInvitationError && error.failure === "not_found") return { status: "off" };
    return { status: "problem", problem: toTeamInvitationProblem(error) };
  }
}

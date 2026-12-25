import type { NextRequest } from "next/server";
import { declineTeamInvitationByKey } from "@/server/team-invitations/http";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest) {
  return declineTeamInvitationByKey(request);
}

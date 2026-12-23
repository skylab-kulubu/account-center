import type { NextRequest } from "next/server";
import { countTeamInvitations } from "@/server/team-invitations/http";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return countTeamInvitations(request);
}

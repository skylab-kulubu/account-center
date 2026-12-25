import type { NextRequest } from "next/server";
import { answerTeamInvitation } from "@/server/team-invitations/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; action: string }> },
) {
  const { id, action } = await params;
  return answerTeamInvitation(request, id, action);
}

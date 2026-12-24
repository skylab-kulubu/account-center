import type { NextRequest } from "next/server";
import { membershipReminderRoute } from "@/server/membership/http";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return membershipReminderRoute(request);
}

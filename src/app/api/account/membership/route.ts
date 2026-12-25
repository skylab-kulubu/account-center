import type { NextRequest } from "next/server";
import { membershipRoute } from "@/server/membership/http";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return membershipRoute(request);
}

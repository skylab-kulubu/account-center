import type { NextRequest } from "next/server";
import { createAccessRequest, readAccessRequests } from "@/server/access-requests/http";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return readAccessRequests(request);
}

export function POST(request: NextRequest) {
  return createAccessRequest(request);
}

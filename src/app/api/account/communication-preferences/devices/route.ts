import type { NextRequest } from "next/server";
import { handleDevices } from "@/server/communication-preferences/devices";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return handleDevices(request, { kind: "list" });
}

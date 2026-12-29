import type { NextRequest } from "next/server";
import { handleDevices } from "@/server/communication-preferences/devices";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleDevices(request, { kind: "remove", id: (await params).id });
}

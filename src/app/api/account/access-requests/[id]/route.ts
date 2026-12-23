import type { NextRequest } from "next/server";
import { cancelAccessRequest } from "@/server/access-requests/http";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return cancelAccessRequest(request, (await params).id);
}

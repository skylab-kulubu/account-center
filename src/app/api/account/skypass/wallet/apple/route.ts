import type { NextRequest } from "next/server";
import { createAppleWalletPass, revokeAppleWalletPass } from "@/server/skypass-wallet/http";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest) {
  return createAppleWalletPass(request);
}

export function DELETE(request: NextRequest) {
  return revokeAppleWalletPass(request);
}

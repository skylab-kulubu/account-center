"use client";

import { usePathname } from "next/navigation";
import { PageSkeleton } from "@/components/ui-states";
import { documentTitleOf, matchAccountRoute } from "@/config/account-routes";

export default function AccountLoading() {
  const route = matchAccountRoute(usePathname());
  return (
    <>
      {/* Next.js tells a screen reader the page's title once, when this is shown. The page's own
          title arrives a moment later, so without this one nothing is said. */}
      {route ? <title>{documentTitleOf(route.documentTitle)}</title> : null}
      <PageSkeleton label="Hesap ayarları yükleniyor" />
    </>
  );
}

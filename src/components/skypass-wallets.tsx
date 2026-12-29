"use client";

import { WalletCards } from "lucide-react";
import { AppleWalletCard, useApplePlatform } from "@/components/apple-wallet-card";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { SkyPassWalletCard } from "@/components/skypass-wallet-card";

/**
 * SkyPass in the wallets core offers. A Mac is the one place where both can be
 * added, so there they share one box: the title once, then a half for each
 * wallet with its own button, state and errors. Elsewhere each keeps its box.
 */
export function SkyPassWallets({ google, apple, csrfToken }: {
  google: { issued: boolean } | null;
  apple: { available: boolean; issued: boolean } | null;
  csrfToken: string;
}) {
  const platform = useApplePlatform();
  if (google && apple && (platform === "mac" || platform === null)) {
    return (
      <SettingsGroup>
        <SettingsRow icon={<WalletCards aria-hidden="true" />} title="SkyPass" />
        {/* Before the browser has said what it is, the title alone: the same box a Mac then fills. */}
        {platform === "mac" ? (
          <li className="grid gap-x-4 gap-y-5 px-4 py-3 sm:grid-cols-2">
            <SkyPassWalletCard shared initialIssued={google.issued} csrfToken={csrfToken} />
            <AppleWalletCard shared available={apple.available} initialIssued={apple.issued} csrfToken={csrfToken} />
          </li>
        ) : null}
      </SettingsGroup>
    );
  }
  return (
    <>
      {google ? <SkyPassWalletCard initialIssued={google.issued} csrfToken={csrfToken} {...(apple ? { appleOffered: true } : {})} /> : null}
      {apple ? <AppleWalletCard available={apple.available} initialIssued={apple.issued} csrfToken={csrfToken} /> : null}
    </>
  );
}

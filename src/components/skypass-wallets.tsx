"use client";

import { WalletCards } from "lucide-react";
import { useSyncExternalStore } from "react";
import { AppleWalletCard, applePlatform } from "@/components/apple-wallet-card";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { isAppleMobile, SkyPassWalletCard } from "@/components/skypass-wallet-card";

type Device = "mac" | "apple-mobile" | "android" | "desktop";

function device(userAgent: string, maxTouchPoints: number): Device {
  if (isAppleMobile(userAgent, maxTouchPoints)) return "apple-mobile";
  if (applePlatform(userAgent, maxTouchPoints) === "mac") return "mac";
  return /\bAndroid\b/.test(userAgent) ? "android" : "desktop";
}

const subscribeToNothing = () => () => {};

/** `null` until the browser has said what it is. */
function useDevice() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => device(navigator.userAgent, navigator.maxTouchPoints ?? 0),
    () => null,
  );
}

/**
 * SkyPass in the wallets core offers, always in one box. A wallet is shown
 * where it can be added, and anywhere while its pass is active: a lost phone
 * is ended from another device. Only a Mac can add both; there, and where a
 * pass is active in the other wallet, the box has a half for each with its
 * own button, state and errors. One wallet alone draws its own box.
 */
export function SkyPassWallets({ google, apple, csrfToken }: {
  google: { issued: boolean } | null;
  apple: { available: boolean; issued: boolean } | null;
  csrfToken: string;
}) {
  const on = useDevice();
  // With both offered: Google Wallet cannot be added on an iPhone or iPad, nor Apple Wallet anywhere but there and a Mac.
  const showGoogle = google && (!apple || on !== "apple-mobile" || google.issued) ? google : null;
  const showApple = apple && (on === "mac" || on === "apple-mobile" || apple.issued || !google) ? apple : null;

  // Before the browser has said what it is, the title alone: the same box then fills.
  if (google && apple && on === null) {
    return <SettingsGroup><SettingsRow icon={<WalletCards aria-hidden="true" />} title="SkyPass" /></SettingsGroup>;
  }
  if (showGoogle && showApple) {
    const googleHalf = <SkyPassWalletCard key="google" shared initialIssued={showGoogle.issued} csrfToken={csrfToken} />;
    const appleHalf = <AppleWalletCard key="apple" shared available={showApple.available} initialIssued={showApple.issued} csrfToken={csrfToken} />;
    return (
      <SettingsGroup>
        <SettingsRow icon={<WalletCards aria-hidden="true" />} title="SkyPass" />
        {/* Side by side only where each half fits Google's artwork (272 px wide, never shrunk). */}
        <li className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,272px),1fr))] gap-x-4 gap-y-5 px-4 py-3">
          {on === "apple-mobile" ? [appleHalf, googleHalf] : [googleHalf, appleHalf]}
        </li>
      </SettingsGroup>
    );
  }
  if (showGoogle) {
    return (
      <SkyPassWalletCard
        initialIssued={showGoogle.issued}
        csrfToken={csrfToken}
        note={apple && on === "desktop" ? "iPhone kullanıyorsan bu sayfayı iPhone’unda aç." : undefined}
      />
    );
  }
  return showApple
    ? <AppleWalletCard available={showApple.available} initialIssued={showApple.issued} csrfToken={csrfToken} />
    : null;
}

"use client";

import { Trash2, WalletCards } from "lucide-react";
import { ConfirmDialog } from "@skylab-kulubu/skylcn-ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MouseEvent } from "react";
import { AppleWalletButton } from "@/components/apple-wallet-button";
import { DangerTextButton, SettingsGroup, SettingsRow } from "@/components/settings";
import {
  FeedbackBanner,
  networkProblem,
  parseProblem,
  responseJson,
  SUDO_LINK_MARGIN_MS,
} from "@/components/skypass-wallet-feedback";
import type { Feedback, SafeProblem } from "@/components/skypass-wallet-feedback";
import { useSudo } from "@/components/sudo-provider";
import { ActionProgress } from "@/components/ui-states";
import { APPLE_WALLET_PASS_TYPE } from "@/lib/skypass-wallet";

type Pending = "add" | "revoke" | null;

export type ApplePlatform = "iphone" | "iphone-other-browser" | "mac" | "other";

const PASS_ROUTE = "/api/account/skypass/wallet/apple";
const PASS_FILE = "SkyPass.pkpass";

const addFallback: SafeProblem = {
  title: "Apple Cüzdan kartı alınamadı",
  detail: "Biraz sonra yeniden dene.",
  status: 500,
};

const revokeFallback: SafeProblem = {
  title: "Kart iptal edilemedi",
  detail: "Biraz sonra yeniden dene.",
  status: 500,
};

/**
 * Apple lets a pass be added from a web page on an iPhone or a Mac and asks
 * for an instruction everywhere else (Add to Apple Wallet guidelines, "Web
 * pages"); an iPad, which calls itself a Mac but has a touch screen, counts
 * as elsewhere. On an iPhone only Safari is known to hand a `.pkpass` to
 * Wallet, and only its own user agent is exactly `Version/… Mobile/… Safari/…`
 * at the end: the others add a name to it, web views inside apps leave parts out.
 */
export function applePlatform(userAgent: string, maxTouchPoints: number): ApplePlatform {
  if (/\b(?:iPhone|iPod)\b/.test(userAgent)) {
    return /\bVersion\/\S+ Mobile\/\S+ Safari\/\S+$/.test(userAgent) ? "iphone" : "iphone-other-browser";
  }
  return /\bMacintosh\b/.test(userAgent) && maxTouchPoints <= 1 ? "mac" : "other";
}

const subscribeToNothing = () => () => {};

function useApplePlatform() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => applePlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0),
    () => null,
  );
}

const whereToOpen: Partial<Record<ApplePlatform, string>> = {
  "iphone-other-browser": "Apple Cüzdan’a eklemek için bu sayfayı Safari’de aç.",
  other: "Apple Cüzdan’a eklemek için bu sayfayı iPhone’unda Safari’de ya da Mac’inde aç.",
};

/**
 * Safari on an iPhone opens Wallet's own sheet when it is sent to the pass;
 * the `download` attribute would put it in Files instead. A Mac gets the
 * file, which opens in Wallet's window. The object URL lives in this page
 * only and is dropped once the browser had time to read it.
 */
function handOver(bytes: ArrayBuffer, platform: ApplePlatform | null) {
  const url = URL.createObjectURL(new Blob([bytes], { type: APPLE_WALLET_PASS_TYPE }));
  if (platform === "iphone") {
    window.location.assign(url);
  } else {
    const link = document.createElement("a");
    link.href = url;
    link.download = PASS_FILE;
    link.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * SkyPass in Apple Wallet (core `docs/skypass-apple-wallet.md`). Rendered
 * only while core offers it, or while the person still has a pass core can no
 * longer renew (`available: false`): then there is no button, but the pass
 * can be ended. Every request answers the same pass with the current name,
 * so the button stays after the first time.
 *
 * Asking for the pass needs Sudo mode, like Google Wallet's link; the pass
 * needs no new tab, so it follows the Sudo dialog without a second press.
 * Ending it needs none.
 */
export function AppleWalletCard({ available, initialIssued, csrfToken, shared = false }: {
  available: boolean;
  initialIssued: boolean;
  csrfToken: string;
  /** Drawn inside the SkyPass box beside Google Wallet's half: no box or title of its own, and every line says whose it is. */
  shared?: boolean;
}) {
  const [issued, setIssued] = useState(initialIssued);
  const [off, setOff] = useState(!available);
  const [pending, setPending] = useState<Pending>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const { ensureSudo, invalidateSudo, sudoExpiresAt } = useSudo();
  const platform = useApplePlatform();
  const revokeTrigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const restoreFocus = useRef<"revoke" | "add" | null>(null);
  /** Set synchronously on the first press, so a double click cannot start a second request before React re-renders. */
  const inFlight = useRef(false);

  useEffect(() => {
    if (pending || confirmRevoke || !restoreFocus.current) return;
    const target = restoreFocus.current === "revoke" ? revokeTrigger.current : addButton.current;
    restoreFocus.current = null;
    // Neither button may be left: after ending the pass where it cannot be added, or once Apple Wallet is off.
    (target?.isConnected ? target : section.current)?.focus();
  }, [confirmRevoke, issued, pending]);

  async function send(method: "POST" | "DELETE") {
    return fetch(PASS_ROUTE, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-csrf-token": csrfToken },
    });
  }

  function fail(problem: SafeProblem & { code?: string }) {
    if (problem.code === "skypass_apple_wallet_off") setOff(true);
    if (problem.code === "skypass_apple_pass_revoked") setIssued(false);
    setFeedback({ tone: "danger", problem });
  }

  /** `null` when the person closed the Sudo dialog. */
  async function requestPass(): Promise<Response | null> {
    if (!sudoExpiresAt || sudoExpiresAt.getTime() - Date.now() < SUDO_LINK_MARGIN_MS) {
      if (!await ensureSudo()) return null;
    }
    const response = await send("POST");
    if (response.status !== 428) return response;
    // The server has the last word on the proof's life.
    invalidateSudo();
    return await ensureSudo({ challenged: true }) ? send("POST") : null;
  }

  const add = async () => {
    if (pending || inFlight.current) return;
    inFlight.current = true;
    restoreFocus.current = "add";
    setFeedback(null);
    setPending("add");
    try {
      const response = await requestPass();
      if (!response) return;
      if (!response.ok) {
        fail(parseProblem(await responseJson(response), response.status, addFallback));
        return;
      }
      if (response.headers.get("content-type") !== APPLE_WALLET_PASS_TYPE) {
        fail({ ...addFallback, detail: "Sayfayı yenile.", status: 502 });
        return;
      }
      const pass = await response.arrayBuffer();
      setIssued(true);
      handOver(pass, platform);
      setFeedback({
        tone: "success",
        message: platform === "iphone" ? "Kart hazır. Açılan pencerede Ekle’ye bas." : `${PASS_FILE} indirildi. Dosyayı açıp Ekle’ye bas.`,
      });
    } catch {
      fail(networkProblem);
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  };

  const revoke = async () => {
    if (pending) return;
    setPending("revoke");
    setFeedback(null);
    restoreFocus.current = "revoke";
    try {
      const response = await send("DELETE");
      if (response.status !== 204) {
        fail(parseProblem(await responseJson(response), response.status, revokeFallback));
        return;
      }
      setIssued(false);
      restoreFocus.current = "add";
      setFeedback({ tone: "success", message: "Kart iptal edildi." });
    } catch {
      fail(networkProblem);
    } finally {
      setConfirmRevoke(false);
      setPending(null);
    }
  };

  const status = off
    ? issued ? "Kart etkin. Apple Cüzdan için şu anda yeni kart verilemiyor." : "Apple Cüzdan şu anda kullanılamıyor."
    : issued ? "Kart etkin." : undefined;
  const elsewhere = off || !platform ? undefined : whereToOpen[platform];

  const canAddHere = platform === "iphone" || platform === "mac";
  const addAction = !off && canAddHere ? (
    <>
      <AppleWalletButton
        ref={addButton}
        busy={pending === "add"}
        disabled={pending !== null}
        onClick={() => void add()}
      />
      {pending === "add" ? <ActionProgress label="Kart hazırlanıyor" /> : null}
    </>
  ) : null;
  const askRevoke = (event: MouseEvent<HTMLButtonElement>) => {
    revokeTrigger.current = event.currentTarget;
    setConfirmRevoke(true);
  };
  const revokeDialog = (
    <ConfirmDialog
      open={confirmRevoke}
      onOpenChange={(open) => {
        if (open) return;
        restoreFocus.current = "revoke";
        setConfirmRevoke(false);
      }}
      title="Apple Cüzdan kartı iptal edilsin mi?"
      description="Karttaki kod kapıyı açmaz olur. Kartı telefonundan ayrıca silmen gerekir."
      actionLabel="Kartı iptal et"
      stallMessage="Yanıt gecikti; istek sürüyor."
      destructive
      pending={pending === "revoke"}
      onAction={() => void revoke()}
    />
  );

  if (shared) {
    return (
      <section ref={section} aria-label="Apple Cüzdan" className="skypass-wallet-half text-xs text-pretty text-muted-foreground" tabIndex={-1}>
        {addAction ? <div className="skypass-wallet-half__add">{addAction}</div> : null}
        {feedback ? <FeedbackBanner feedback={feedback} /> : null}
        {off && canAddHere && feedback?.tone !== "danger" ? <p>{issued ? "Apple Cüzdan için şu anda yeni kart verilemiyor." : "Apple Cüzdan şu anda kullanılamıyor."}</p> : null}
        {elsewhere && !initialIssued ? <p>{elsewhere}</p> : null}
        {issued ? (
          <>
            <p>Apple Cüzdan kartı etkin. Telefonunu kaybettiysen iptal et.</p>
            <DangerTextButton className="-ml-3.75" disabled={pending !== null} onClick={askRevoke} type="button">
              Kartı iptal et
            </DangerTextButton>
          </>
        ) : null}
        {revokeDialog}
      </section>
    );
  }

  return (
    <section ref={section} aria-label="Apple Cüzdan" className="flex flex-col gap-3 outline-hidden" tabIndex={-1}>
      {feedback ? <FeedbackBanner feedback={feedback} /> : null}
      <SettingsGroup footer={issued ? "Telefonunu kaybettiysen kartı iptal et." : undefined}>
        <SettingsRow
          detail={[status, elsewhere].filter(Boolean).join(" ") || undefined}
          icon={<WalletCards aria-hidden="true" />}
          title="SkyPass"
        />
        {addAction ? (
          <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-muted-foreground">{addAction}</li>
        ) : null}
        {issued ? (
          <SettingsRow
            disabled={pending !== null}
            icon={<Trash2 aria-hidden="true" />}
            onPress={askRevoke}
            title="Kartı iptal et"
            tone="danger"
          />
        ) : null}
      </SettingsGroup>
      {revokeDialog}
    </section>
  );
}

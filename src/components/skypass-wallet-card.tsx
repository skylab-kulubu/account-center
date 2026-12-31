"use client";

import { Trash2, WalletCards } from "lucide-react";
import { ConfirmDialog } from "@skylab-kulubu/skylcn-ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MouseEvent } from "react";
import { DangerTextButton, SettingsGroup, SettingsRow } from "@/components/settings";
import {
  FeedbackBanner,
  isObject,
  networkProblem,
  parseProblem,
  responseJson,
  SUDO_LINK_MARGIN_MS,
} from "@/components/skypass-wallet-feedback";
import type { Feedback, SafeProblem } from "@/components/skypass-wallet-feedback";
import { useSudo } from "@/components/sudo-provider";
import { ActionProgress } from "@/components/ui-states";
import {
  GOOGLE_WALLET_BADGE_SRC,
  GOOGLE_WALLET_BUTTON_LABEL,
  GOOGLE_WALLET_BUTTON_SRC,
  GOOGLE_WALLET_CONDENSED_MEDIA,
  isGoogleWalletSaveUrl,
} from "@/lib/skypass-wallet";

type Pending = "verify" | "link" | "revoke" | null;

type Platform = "unknown" | "apple-mobile" | "other";

const LINK_ROUTE = "/api/account/skypass/wallet/google";

const linkFallback: SafeProblem = {
  title: "Google Cüzdan açılamadı",
  detail: "Biraz sonra yeniden dene.",
  status: 500,
};

const revokeFallback: SafeProblem = {
  title: "Pas kaldırılamadı",
  detail: "Biraz sonra yeniden dene.",
  status: 500,
};

const contractProblem: SafeProblem = {
  title: "Google Cüzdan açılamadı",
  detail: "Sayfayı yenile.",
  status: 502,
};

/**
 * Google Wallet has no iPhone or iPad app, so the button is not offered
 * there. iPadOS asks for desktop sites as a Mac by default; a real Mac has
 * no touch screen, so a "Macintosh" with touch points is an iPad. Decided in
 * the browser only: the server never sees `maxTouchPoints`.
 */
export function isAppleMobile(userAgent: string, maxTouchPoints: number) {
  if (/\b(?:iPhone|iPad|iPod)\b/.test(userAgent)) return true;
  return /\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1;
}

const subscribeToNothing = () => () => {};

function usePlatform(): Platform {
  return useSyncExternalStore(
    subscribeToNothing,
    () => (isAppleMobile(navigator.userAgent, navigator.maxTouchPoints ?? 0) ? "apple-mobile" : "other"),
    () => "unknown",
  );
}

/**
 * Opens an empty tab synchronously inside the click, so the browser counts
 * it as a user gesture even though the link arrives after a request. The
 * tab gets no opener; it is pointed at the save link with `replace` (no
 * blank entry in its history) once the link is here, or closed on failure.
 * `null` when the browser refused a new tab.
 */
function openPendingTab(): Window | null {
  let tab: Window | null = null;
  try {
    tab = window.open("", "_blank");
  } catch {
    return null;
  }
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = "Google Cüzdan";
    tab.document.body.textContent = "Google Cüzdan bağlantısı hazırlanıyor…";
  } catch {
    // The empty tab is ours (about:blank); if a browser walls it off, the navigation below still works.
  }
  return tab;
}

/**
 * SkyPass in Google Wallet (core `docs/skypass-google-wallet.md`). Rendered
 * only while core says Google Wallet is on. The save link has no expiry and
 * whoever saves it first owns the pass, so it lives in a local variable for
 * the one navigation it is fetched for: it is never put in state, the DOM,
 * storage, a log, a query string or an error message.
 *
 * Asking for the link needs Sudo mode. Without a fresh proof the click only
 * opens the Sudo dialog and asks for a second press, so the tab is always
 * opened by a click of its own (popup blockers allow it) rather than after a
 * dialog of unknown length. Ending the pass needs no Sudo mode.
 */
export function SkyPassWalletCard({ initialIssued, csrfToken, note, shared = false }: {
  initialIssued: boolean;
  csrfToken: string;
  /** A quiet line under the button. */
  note?: string;
  /** Drawn inside the SkyPass box beside Apple Wallet's half: no box or title of its own, and every line says whose it is. */
  shared?: boolean;
}) {
  const [issued, setIssued] = useState(initialIssued);
  const [off, setOff] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const { ensureSudo, invalidateSudo, sudoExpiresAt } = useSudo();
  const platform = usePlatform();
  const revokeTrigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const restoreFocus = useRef<"revoke" | "add" | null>(null);
  /** Set synchronously on the first press, so a double click cannot start a second request before React re-renders. */
  const linkInFlight = useRef(false);

  useEffect(() => {
    if (pending || confirmRevoke || !restoreFocus.current) return;
    const target = restoreFocus.current === "revoke" ? revokeTrigger.current : addButton.current;
    restoreFocus.current = null;
    // Neither button may be left: after ending the pass on an iPhone, or once Google Wallet is off.
    (target?.isConnected ? target : section.current)?.focus();
  }, [confirmRevoke, issued, pending]);

  async function send(method: "POST" | "DELETE") {
    return fetch(LINK_ROUTE, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-csrf-token": csrfToken },
    });
  }

  function fail(problem: SafeProblem & { code?: string }) {
    if (problem.code === "skypass_google_wallet_off") {
      setOff(true);
      // The pressed button is about to go; without this the focus would fall to the page.
      restoreFocus.current ??= "add";
    }
    setFeedback({ tone: "danger", problem });
  }

  async function verifyFirst(challenged: boolean) {
    linkInFlight.current = true;
    setPending("verify");
    try {
      if (await ensureSudo(challenged ? { challenged: true } : undefined)) {
        restoreFocus.current = "add";
        setFeedback({
          tone: "success",
          message: `Kimliğin doğrulandı. “${GOOGLE_WALLET_BUTTON_LABEL}” düğmesine yeniden bas.`,
        });
      }
    } finally {
      linkInFlight.current = false;
      setPending(null);
    }
  }

  const add = () => {
    if (pending || linkInFlight.current) return;
    linkInFlight.current = true;
    setFeedback(null);
    if (!sudoExpiresAt || sudoExpiresAt.getTime() - Date.now() < SUDO_LINK_MARGIN_MS) {
      void verifyFirst(false);
      return;
    }
    const tab = openPendingTab();
    setPending("link");
    void (async () => {
      try {
        let response: Response;
        try {
          response = await send("POST");
        } catch {
          tab?.close();
          fail(networkProblem);
          return;
        }
        if (response.status === 428) {
          // The server has the last word on the proof's life: verify, then ask for a fresh click.
          tab?.close();
          invalidateSudo();
          await verifyFirst(true);
          return;
        }
        const body = await responseJson(response);
        if (!response.ok) {
          tab?.close();
          fail(parseProblem(body, response.status, linkFallback));
          return;
        }
        const saveUrl = isObject(body) ? body.saveUrl : undefined;
        if (!isGoogleWalletSaveUrl(saveUrl)) {
          tab?.close();
          fail(contractProblem);
          return;
        }
        // The pass is active even if the person never saves it on a phone.
        setIssued(true);
        if (tab === null) {
          // No new tab was allowed: this tab goes to Google instead.
          window.location.assign(saveUrl);
        } else if (tab.closed) {
          // The person closed the waiting tab: they changed their mind, so this tab stays here.
          restoreFocus.current = "add";
          setFeedback({
            tone: "info",
            message: "Google Cüzdan sekmesi kapandı. Yeniden deneyebilirsin.",
          });
        } else {
          tab.location.replace(saveUrl);
          setFeedback({
            tone: "success",
            message: "Google Cüzdan yeni sekmede açıldı.",
          });
        }
      } finally {
        linkInFlight.current = false;
        setPending(null);
      }
    })();
  };

  const revoke = async () => {
    if (pending) return;
    setPending("revoke");
    setFeedback(null);
    try {
      let response: Response;
      try {
        response = await send("DELETE");
      } catch {
        restoreFocus.current = "revoke";
        fail(networkProblem);
        return;
      }
      if (response.status !== 204) {
        restoreFocus.current = "revoke";
        fail(parseProblem(await responseJson(response), response.status, revokeFallback));
        return;
      }
      setIssued(false);
      restoreFocus.current = "add";
      setFeedback({
        tone: "success",
        message: "Pas kaldırıldı.",
      });
    } finally {
      setConfirmRevoke(false);
      setPending(null);
    }
  };

  // Why there is nothing to add it with here; under the rows once a pass exists
  const noButton = !off && platform === "apple-mobile" ? "Google Cüzdan iPhone’da yok." : undefined;

  const addAction = !off && platform === "other" ? (
    <>
      <button
        ref={addButton}
        className="google-wallet-button"
        type="button"
        disabled={pending !== null}
        aria-busy={pending === "link" || pending === "verify"}
        onClick={add}
      >
        {/* Google's own artwork, unaltered (brand guidelines); next/image would re-encode it. */}
        <picture>
          <source media={GOOGLE_WALLET_CONDENSED_MEDIA} srcSet={GOOGLE_WALLET_BADGE_SRC} />
          <img alt={GOOGLE_WALLET_BUTTON_LABEL} src={GOOGLE_WALLET_BUTTON_SRC} />
        </picture>
      </button>
      {pending === "link" ? <ActionProgress label="Bağlantı hazırlanıyor" /> : null}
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
      title="Pas Google Cüzdan’dan kaldırılsın mı?"
      description="Telefonundaki SkyPass kodları kapıyı açmaz olur."
      actionLabel="Pası kaldır"
      stallMessage="Yanıt gecikti; istek sürüyor."
      destructive
      pending={pending === "revoke"}
      onAction={() => void revoke()}
    />
  );

  if (shared) {
    return (
      <section ref={section} aria-label="Google Cüzdan" className="skypass-wallet-half text-xs text-pretty text-muted-foreground" tabIndex={-1}>
        {addAction ? <div className="skypass-wallet-half__add">{addAction}</div> : null}
        {feedback ? <FeedbackBanner feedback={feedback} /> : null}
        {off && feedback?.tone !== "danger" ? <p>Google Cüzdan şu anda kullanılamıyor.</p> : null}
        {!off && issued ? (
          <>
            <p>Google Cüzdan pası etkin. Telefonunu kaybettiysen kaldır.</p>
            <DangerTextButton className="-ml-3.75" disabled={pending !== null} onClick={askRevoke} type="button">
              Pası kaldır
            </DangerTextButton>
          </>
        ) : null}
        {revokeDialog}
      </section>
    );
  }

  return (
    <section ref={section} aria-label="Google Cüzdan" className="flex flex-col gap-3 outline-hidden" tabIndex={-1}>
      {feedback ? <FeedbackBanner feedback={feedback} /> : null}
      <SettingsGroup footer={issued ? `${noButton ? `${noButton} ` : ""}Telefonunu kaybettiysen pası kaldır.` : undefined}>
        <SettingsRow
          detail={off
            ? "Google Cüzdan şu anda kullanılamıyor."
            : issued
              ? "Pas etkin."
              : noButton}
          icon={<WalletCards aria-hidden="true" />}
          title="SkyPass"
        />
        {addAction ? (
          <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-muted-foreground">
            {addAction}
            {note ? <p className="basis-full">{note}</p> : null}
          </li>
        ) : null}
        {!off && issued ? (
          <SettingsRow
            disabled={pending !== null}
            icon={<Trash2 aria-hidden="true" />}
            onPress={askRevoke}
            title="Cüzdandan kaldır"
            tone="danger"
          />
        ) : null}
      </SettingsGroup>
      {revokeDialog}
    </section>
  );
}

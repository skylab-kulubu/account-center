"use client";

import { Trash2, WalletCards } from "lucide-react";
import { Button, ConfirmDialog, Notice } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { useSudo } from "@/components/sudo-provider";
import { ActionProgress } from "@/components/ui-states";
import {
  GOOGLE_WALLET_BADGE_SRC,
  GOOGLE_WALLET_BUTTON_LABEL,
  GOOGLE_WALLET_BUTTON_SRC,
  GOOGLE_WALLET_CONDENSED_MEDIA,
  isGoogleWalletSaveUrl,
} from "@/lib/skypass-wallet";

type SafeProblem = { title: string; detail: string; status: number };

type Feedback =
  | { tone: "success" | "info"; message: string }
  | { tone: "danger"; problem: SafeProblem };

type Pending = "verify" | "link" | "revoke" | null;

type Platform = "unknown" | "apple-mobile" | "other";

const LINK_ROUTE = "/api/account/skypass/wallet/google";
const LOGIN_HREF = "/login?returnTo=%2Fclub-profile";
/** A proof with less life than this is renewed first: core may take up to 20 s to write the pass. */
const SUDO_LINK_MARGIN_MS = 60_000;

const networkProblem: SafeProblem = {
  title: "Bağlantı kurulamadı",
  detail: "İnternet bağlantını kontrol edip yeniden dene.",
  status: 0,
};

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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function responseJson(response: Response) {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

/** Only bounded `title`/`detail` text and the retry hint reach the DOM; anything else falls back. */
function parseProblem(value: unknown, status: number, fallback: SafeProblem): SafeProblem & { code?: string } {
  if (!isObject(value)) return { ...fallback, status };
  const seconds = typeof value.retryAfterSeconds === "number" && Number.isSafeInteger(value.retryAfterSeconds) &&
    value.retryAfterSeconds > 0 && value.retryAfterSeconds <= 3_600
    ? value.retryAfterSeconds
    : null;
  const detail = typeof value.detail === "string" && value.detail.length <= 512 ? value.detail : fallback.detail;
  return {
    title: typeof value.title === "string" && value.title.length <= 160 ? value.title : fallback.title,
    detail: seconds === null ? detail : `${detail} ${seconds} saniye sonra yeniden dene.`,
    status,
    ...(typeof value.code === "string" && value.code.length <= 64 ? { code: value.code } : {}),
  };
}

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

function FeedbackBanner({ feedback }: { feedback: Feedback }) {
  if (feedback.tone !== "danger") {
    return <Notice tone={feedback.tone}>{feedback.message}</Notice>;
  }
  const { problem } = feedback;
  return (
    <Notice
      action={problem.status === 401 ? (
        <Button render={<Link href={LOGIN_HREF} />} size="sm" variant="link">Yeniden giriş yap</Button>
      ) : undefined}
      title={problem.title}
      tone="danger"
    >
      {problem.detail}
    </Notice>
  );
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
export function SkyPassWalletCard({ initialIssued, csrfToken }: { initialIssued: boolean; csrfToken: string }) {
  const [issued, setIssued] = useState(initialIssued);
  const [off, setOff] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const { ensureSudo, invalidateSudo, sudoExpiresAt } = useSudo();
  const platform = usePlatform();
  const revokeTrigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<"revoke" | "add" | null>(null);
  /** Set synchronously on the first press, so a double click cannot start a second request before React re-renders. */
  const linkInFlight = useRef(false);

  useEffect(() => {
    if (pending || confirmRevoke || !restoreFocus.current) return;
    const target = restoreFocus.current === "revoke" ? revokeTrigger.current : addButton.current;
    restoreFocus.current = null;
    if (target?.isConnected) target.focus();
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
    if (problem.code === "skypass_google_wallet_off") setOff(true);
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

  return (
    <section aria-label="Google Cüzdan" className="flex flex-col gap-3">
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
        {!off && platform === "other" ? (
          <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-muted-foreground">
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
          </li>
        ) : null}
        {!off && issued ? (
          <SettingsRow
            disabled={pending !== null}
            icon={<Trash2 aria-hidden="true" />}
            onPress={(event) => {
              revokeTrigger.current = event.currentTarget;
              setConfirmRevoke(true);
            }}
            title="Cüzdandan kaldır"
            tone="danger"
          />
        ) : null}
      </SettingsGroup>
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
    </section>
  );
}

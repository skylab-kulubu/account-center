"use client";

import { Notice } from "@skylab-kulubu/skylcn-ui";
import { usePathname, useSearchParams } from "next/navigation";
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { PageNotice } from "@/components/security-shared";
import { SudoDialog } from "@/components/sudo-dialog";
import type { SudoVerification } from "@/components/sudo-dialog";

/**
 * Window events that open the dialog from outside the React tree. No product
 * screen triggers Sudo mode until the security page ships (A5), so the
 * browser tests use these to drive the real dialog; they are the only
 * consumer. `SUDO_REQUEST_EVENT` behaves like `ensureSudo()`, and
 * `SUDO_RESULT_EVENT` carries `{ verified, expiresAt }`.
 */
export const SUDO_REQUEST_EVENT = "account-center:sudo-request";
export const SUDO_RESULT_EVENT = "account-center:sudo-result";
/** A local proof with less life than this is treated as stale; the server enforces the real deadline. */
const LOCAL_SUDO_MARGIN_MS = 15_000;

export type EnsureSudoOptions = {
  /**
   * Set when a mutation just answered `428 sudo_required`: the server has the
   * final word, so any deadline this page remembered is dropped before the
   * dialog opens.
   */
  challenged?: boolean;
};

export type SudoContextValue = {
  /**
   * Resolves `true` once the person holds a fresh sudo proof: immediately when
   * one is known locally, otherwise after the dialog succeeds (the dialog
   * itself closes at once when the server reports an active proof). Resolves
   * `false` when the person dismisses the dialog. Call it after a mutation
   * answered `428 sudo_required` (with `challenged: true`), then retry.
   */
  ensureSudo: (options?: EnsureSudoOptions) => Promise<boolean>;
  /** Forgets the locally remembered deadline; the next `ensureSudo` asks the server again. */
  invalidateSudo: () => void;
  /** Deadline of the last proof this page saw, or `null`. */
  sudoExpiresAt: Date | null;
};

const SudoContext = createContext<SudoContextValue | null>(null);

type ReturnNotice = { tone: "positive" | "neutral" | "warning"; title: string; detail: string };

const notices: Record<string, ReturnNotice> = {
  confirmed: {
    tone: "positive",
    title: "Kimliğin doğrulandı",
    detail: "",
  },
  cancelled: {
    tone: "neutral",
    title: "Doğrulama iptal edildi.",
    detail: "Değişiklik yapılmadı.",
  },
  method_available: {
    tone: "warning",
    title: "YTÜ hesabıyla doğrulama gerekmiyor",
    detail: "Parolan, passkey’in ya da doğrulama uygulamanla doğrula.",
  },
  unavailable: {
    tone: "warning",
    title: "Kimliğin doğrulanamadı",
    detail: "Biraz sonra yeniden dene.",
  },
};

/**
 * Announces how the Microsoft round trip ended and strips `?sudo=` from the
 * address. It never marks sudo locally: the proof lives on the server and
 * the dialog learns about it from `GET /api/account/sudo/methods`.
 */
function ReauthenticationNotice() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  // The Microsoft round trip ends in a full navigation, so the outcome is read once at mount.
  const [notice, setNotice] = useState<ReturnNotice | null>(() => {
    const outcome = searchParams.get("sudo");
    return outcome && Object.hasOwn(notices, outcome) ? notices[outcome] ?? null : null;
  });
  const handled = useRef(false);
  const result = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const [announced, setAnnounced] = useState(false);

  const dismiss = useCallback(() => {
    const main = result.current?.closest("main");
    scrolled.current = main?.scrollTop ?? 0;
    if (result.current?.contains(document.activeElement)) main?.focus({ preventScroll: true });
    setNotice(null);
  }, []);

  // After the result leaves, scrolling belongs to the document again. Keep the same rows in view.
  useLayoutEffect(() => {
    if (!notice && scrolled.current) window.scrollBy(0, scrolled.current);
  }, [notice]);

  useEffect(() => {
    if (!notice || handled.current) return;
    handled.current = true;
    const remaining = new URLSearchParams(searchParams.toString());
    remaining.delete("sudo");
    const query = remaining.toString();
    window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
  }, [notice, pathname, searchParams]);

  useEffect(() => {
    if (!notice) return;
    // A page restored from the browser's back/forward cache must not repeat the result.
    window.addEventListener("pagehide", dismiss);
    return () => window.removeEventListener("pagehide", dismiss);
  }, [notice, dismiss]);

  useEffect(() => {
    if (notice !== notices.cancelled) return;
    // The live region must exist before it receives the text.
    if (!announced) {
      const frame = window.requestAnimationFrame(() => setAnnounced(true));
      return () => window.cancelAnimationFrame(frame);
    }
    const timeout = window.setTimeout(dismiss, 12_000);
    return () => window.clearTimeout(timeout);
  }, [notice, announced, dismiss]);

  if (!notice) return null;
  if (notice === notices.cancelled || notice === notices.unavailable) {
    return (
      <div
        className="pointer-events-none fixed inset-x-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-sm"
        data-reauth-result=""
        ref={result}
      >
        {notice === notices.cancelled ? (
          <Notice
            aria-atomic="true"
            aria-live="polite"
            className="gap-[9px] rounded-xl border-0 bg-foreground px-3.5 py-[13px] text-popover dark:bg-popover dark:text-foreground dark:ring-1 dark:ring-border-strong [&>svg]:text-current [&_div]:text-inherit aria-busy:opacity-0"
            aria-busy={!announced}
            role="status"
          >
            <span className="block text-[0.875rem] leading-5 font-[450] text-balance">
              {announced ? `${notice.title} ${notice.detail}` : null}
            </span>
          </Notice>
        ) : (
          <Notice
            className="pointer-events-auto rounded-xl bg-popover pr-12 [&>button]:top-0 [&>button]:right-0 [&>button]:size-11"
            onDismiss={dismiss}
            title={notice.title}
            tone="warning"
          >
            {notice.detail}
          </Notice>
        )}
      </div>
    );
  }
  return (
    <div className="page-stack mb-6">
      <PageNotice {...notice} />
    </div>
  );
}

/**
 * Hosts the Sudo mode dialog for the account pages. Any client component asks
 * for a fresh proof with `useSudo().ensureSudo()`; the provider opens the
 * dialog once for concurrent callers and remembers the deadline it saw so a
 * second sensitive action inside the window does not prompt again.
 */
export function SudoProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [expiresAt, setExpiresAt] = useState<Date | null>(null);
  const expiresAtRef = useRef<Date | null>(null);
  const waiters = useRef<Array<(verified: boolean) => void>>([]);
  const returnFocus = useRef<HTMLElement | null>(null);
  const closing = useRef(false);

  const remember = useCallback((deadline: Date | null) => {
    expiresAtRef.current = deadline;
    setExpiresAt(deadline);
  }, []);

  const settle = useCallback((verified: boolean) => {
    const pending = waiters.current;
    waiters.current = [];
    closing.current = true;
    setOpen(false);
    for (const resolve of pending) resolve(verified);
    const target = returnFocus.current;
    returnFocus.current = null;
    queueMicrotask(() => {
      if (target?.isConnected) target.focus();
    });
  }, []);

  // The control that asked for the proof may be disabled while its action waits, so the focus
  // above can fail and the closed dialog leaves it on <body>. A dialog underneath takes it then:
  // the page behind is only aria-hidden, and Tab from nowhere would walk onto it.
  useEffect(() => {
    if (open || !closing.current) return;
    closing.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    dialogs[dialogs.length - 1]?.focus();
  }, [open]);

  const invalidateSudo = useCallback(() => remember(null), [remember]);

  const ensureSudo = useCallback((options: EnsureSudoOptions = {}) => new Promise<boolean>((resolve) => {
    if (options.challenged) remember(null);
    const known = expiresAtRef.current;
    if (known && known.getTime() - Date.now() > LOCAL_SUDO_MARGIN_MS) {
      resolve(true);
      return;
    }
    waiters.current.push(resolve);
    setOpen((current) => {
      if (!current && document.activeElement instanceof HTMLElement) {
        returnFocus.current = document.activeElement;
      }
      return true;
    });
  }), [remember]);

  useEffect(() => {
    const onRequest = (event: Event) => {
      const challenged = event instanceof CustomEvent && event.detail?.challenged === true;
      void ensureSudo({ challenged }).then((verified) => {
        window.dispatchEvent(new CustomEvent(SUDO_RESULT_EVENT, {
          detail: { verified, expiresAt: expiresAtRef.current?.toISOString() ?? null },
        }));
      });
    };
    window.addEventListener(SUDO_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(SUDO_REQUEST_EVENT, onRequest);
  }, [ensureSudo]);

  const onVerified = useCallback((verification: SudoVerification) => {
    const deadline = new Date(verification.expiresAt);
    remember(Number.isFinite(deadline.getTime()) ? deadline : null);
    settle(true);
  }, [remember, settle]);

  const onDismiss = useCallback(() => settle(false), [settle]);

  const value = useMemo<SudoContextValue>(
    () => ({ ensureSudo, invalidateSudo, sudoExpiresAt: expiresAt }),
    [ensureSudo, invalidateSudo, expiresAt],
  );

  return (
    <SudoContext.Provider value={value}>
      <Suspense fallback={null}>
        <ReauthenticationNotice key={pathname} />
      </Suspense>
      {children}
      {open ? (
        <SudoDialog returnTo={pathname} onVerified={onVerified} onDismiss={onDismiss} />
      ) : null}
    </SudoContext.Provider>
  );
}

export function useSudo(): SudoContextValue {
  const context = useContext(SudoContext);
  if (!context) throw new Error("useSudo must be used inside SudoProvider.");
  return context;
}

/** Whether a fetch answer is the sudo challenge a mutation route sends before doing anything. */
export function isSudoRequired(response: Response) {
  return response.status === 428;
}

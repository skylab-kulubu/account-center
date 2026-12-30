"use client";

import { Laptop, LogOut, MonitorSmartphone, Smartphone } from "lucide-react";
import { ConfirmDialog, DialogFooter, Notice } from "@skylab-kulubu/skylcn-ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageNotice } from "@/components/security-shared";
import { DangerTextButton, SettingsGroup, SettingsRow } from "@/components/settings";
import { TaskBody, TaskDetails, TaskDialog } from "@/components/task-dialog";
import { EmptyState, LoadingList, RetryableError } from "@/components/ui-states";
import type { ManagedAccountSession } from "@/server/keycloak-account/types";

type SessionsPayload = {
  sessions: ManagedAccountSession[];
  csrfToken: string;
};

type SafeProblem = {
  title: string;
  detail: string;
};

type Confirmation =
  | { kind: "one"; reference: string; deviceName: string }
  /** `skyApp`: a SkyApp session is listed, so SkyApp is signed out too, also when this page is open inside it. */
  | { kind: "all"; skyApp: boolean };

const dateFormatter = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

const dayFormatter = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", timeZone: "Europe/Istanbul" });
const yearFormatter = new Intl.DateTimeFormat("tr-TR", { dateStyle: "long", timeZone: "Europe/Istanbul" });
const timeFormatter = new Intl.DateTimeFormat("tr-TR", { timeStyle: "short", timeZone: "Europe/Istanbul" });

/** When a device was last used, as short as it can be said: the hour today, the day before that. */
export function lastSeen(value: string, now: Date = new Date()) {
  const at = new Date(value);
  const day = yearFormatter.format(at);
  if (day === yearFormatter.format(now)) return `Bugün ${timeFormatter.format(at)}`;
  return at.getUTCFullYear() === now.getUTCFullYear() ? dayFormatter.format(at) : day;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown) {
  return value === null || (typeof value === "string" && value.length <= 512);
}

function validIsoDate(value: unknown) {
  return typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
}

function validSession(value: unknown): value is ManagedAccountSession {
  if (!isObject(value)) return false;
  if (
    !validIsoDate(value.startedAt) ||
    !validIsoDate(value.lastAccessAt) ||
    !validIsoDate(value.expiresAt) ||
    !(value.app === undefined || optionalText(value.app)) ||
    !optionalText(value.browser) ||
    typeof value.current !== "boolean"
  ) return false;
  if (
    value.reference !== null &&
    (typeof value.reference !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value.reference))
  ) return false;
  if ((value.current && value.reference !== null) || (!value.current && value.reference === null)) {
    return false;
  }
  if (value.device === null) return true;
  return isObject(value.device) &&
    optionalText(value.device.name) &&
    optionalText(value.device.operatingSystem) &&
    optionalText(value.device.operatingSystemVersion) &&
    (value.device.mobile === null || typeof value.device.mobile === "boolean");
}

function parsePayload(value: unknown): SessionsPayload | null {
  if (
    !isObject(value) ||
    !Array.isArray(value.sessions) ||
    !value.sessions.every(validSession) ||
    typeof value.csrfToken !== "string" ||
    value.csrfToken.length < 1 ||
    value.csrfToken.length > 128
  ) return null;
  const currentCount = value.sessions.filter((session) => session.current).length;
  if (value.sessions.length > 0 && currentCount !== 1) return null;
  return { sessions: value.sessions, csrfToken: value.csrfToken };
}

function parseProblem(value: unknown, fallback: SafeProblem): SafeProblem {
  if (!isObject(value)) return fallback;
  return {
    title: typeof value.title === "string" && value.title.length <= 160
      ? value.title
      : fallback.title,
    detail: typeof value.detail === "string" && value.detail.length <= 512
      ? value.detail
      : fallback.detail,
  };
}

async function responseJson(response: Response) {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

/** The device by its own name; Keycloak says "Other" when it has none. */
function deviceName(session: ManagedAccountSession) {
  const { name, operatingSystem } = session.device ?? {};
  return (name && name !== "Other" ? name : operatingSystem) || session.browser || "Bilinmeyen cihaz";
}

/** "Mobile Safari/26.1" as "Safari": the version is in the details. */
function browserName(browser: string | null) {
  return browser?.split("/")[0]?.replace(/\b(?:Mobile|iOS|WebView)\b/g, "").replace(/\s+/g, " ").trim() || null;
}

function DeviceRow({ session, pending, onOpen }: {
  session: ManagedAccountSession;
  pending: boolean;
  onOpen: (session: ManagedAccountSession, trigger: HTMLButtonElement) => void;
}) {
  const DeviceIcon = session.device?.mobile ? Smartphone : Laptop;
  const source = [session.app, browserName(session.browser)].filter(Boolean).join(" · ");
  return (
    <SettingsRow
      detail={(
        <>
          {source ? `${source} · ` : null}
          {session.current
            ? <span className="text-success">Bu cihaz</span>
            : <time dateTime={session.lastAccessAt}>{lastSeen(session.lastAccessAt)}</time>}
        </>
      )}
      disabled={pending && !session.current}
      icon={<DeviceIcon aria-hidden="true" />}
      onPress={(event) => onOpen(session, event.currentTarget)}
      title={deviceName(session)}
    />
  );
}

/** A device's details; another device is signed out from here, this one from the account menu. */
function DeviceDialog({ session, onDismiss, onRevoke }: {
  session: ManagedAccountSession;
  onDismiss: () => void;
  onRevoke: () => void;
}) {
  const time = (value: string) => <time dateTime={value}>{dateFormatter.format(new Date(value))}</time>;
  const system = [session.device?.operatingSystem, session.device?.operatingSystemVersion].filter(Boolean).join(" ");
  return (
    <TaskDialog onDismiss={onDismiss} title={deviceName(session)}>
      <TaskBody>
        <TaskDetails
          items={[
            ...(system ? [{ label: "İşletim sistemi", value: system }] : []),
            ...(session.app ? [{ label: "Uygulama", value: session.app }] : []),
            ...(session.browser ? [{ label: "Tarayıcı", value: session.browser.replace("/", " ") }] : []),
            { label: "Son erişim", value: time(session.lastAccessAt) },
            { label: "Giriş", value: time(session.startedAt) },
            // An app's session lives on while it is used; Keycloak counts this end from its start
            ...(session.app && !session.current ? [] : [{ label: "Bitiş", value: time(session.expiresAt) }]),
          ]}
        />
      </TaskBody>
      {session.current ? null : (
        <DialogFooter>
          <DangerTextButton onClick={onRevoke} type="button">Bu cihazdan çıkış yap</DangerTextButton>
        </DialogFooter>
      )}
    </TaskDialog>
  );
}

const revokeFallback: SafeProblem = {
  title: "Çıkış yapılamadı",
  detail: "Biraz sonra yeniden dene.",
};

/** A refused revoke, so that the confirmation dialog stays open and says why. */
class RevokeFailure extends Error {
  constructor(readonly problem: SafeProblem) {
    super(problem.title);
  }
}

function revokeProblemOf(error: unknown) {
  return error instanceof RevokeFailure ? error.problem : revokeFallback;
}

const unavailableProblem: SafeProblem = {
  title: "Cihazlar yüklenemedi",
  detail: "Biraz sonra yeniden dene.",
};

export function SessionManager() {
  const router = useRouter();
  const [payload, setPayload] = useState<SessionsPayload | null>(null);
  const [problem, setProblem] = useState<SafeProblem | null>(null);
  const [loading, setLoading] = useState(true);
  const [opened, setOpened] = useState<ManagedAccountSession | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  /** The last question asked: its words stay on the dialog while it animates out. */
  const [shownConfirmation, setShownConfirmation] = useState<Confirmation | null>(null);
  const [pending, setPending] = useState(false);
  const [actionProblem, setActionProblem] = useState<SafeProblem | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const firstLoadStarted = useRef(false);
  /** The row a dialog was opened from; the focus goes back to it. */
  const rowTrigger = useRef<HTMLElement | null>(null);
  const successFeedback = useRef<HTMLDivElement | null>(null);
  const focusSuccess = useRef(false);

  const openDevice = useCallback((session: ManagedAccountSession, trigger: HTMLElement) => {
    rowTrigger.current = trigger;
    setOpened(session);
  }, []);

  const openConfirmation = useCallback((next: Confirmation) => {
    setOpened(null);
    setShownConfirmation(next);
    setConfirmation(next);
  }, []);

  const closeDialogs = useCallback(() => {
    setOpened(null);
    setConfirmation(null);
    // The question also closes itself after a successful revoke; the effect below places focus then.
    if (focusSuccess.current) return;
    const trigger = rowTrigger.current;
    rowTrigger.current = null;
    queueMicrotask(() => {
      if (trigger?.isConnected) trigger.focus();
    });
  }, []);

  const load = useCallback(async (preserve = false) => {
    if (!preserve) setLoading(true);
    setProblem(null);
    try {
      const response = await fetch("/api/account/sessions", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const body = await responseJson(response);
      if (response.status === 401) {
        router.replace("/login?returnTo=%2Fsessions");
        return;
      }
      if (!response.ok) {
        setProblem(parseProblem(body, unavailableProblem));
        return;
      }
      const parsed = parsePayload(body);
      if (!parsed) {
        setProblem({
          title: "Cihazlar yüklenemedi",
          detail: "Sayfayı yenile.",
        });
        return;
      }
      setPayload(parsed);
    } catch {
      setProblem(unavailableProblem);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (firstLoadStarted.current) return;
    firstLoadStarted.current = true;
    void load();
  }, [load]);

  useEffect(() => {
    if (pending || confirmation || !focusSuccess.current || !successFeedback.current) return;
    focusSuccess.current = false;
    rowTrigger.current = null;
    successFeedback.current.focus();
  }, [confirmation, pending, success]);

  const revoke = async () => {
    if (!confirmation || !payload) return;
    setPending(true);
    setActionProblem(null);
    setSuccess(null);
    const all = confirmation.kind === "all";
    const url = all
      ? "/api/account/sessions"
      : `/api/account/sessions/${encodeURIComponent(confirmation.reference)}`;
    try {
      const response = await fetch(url, {
        method: "DELETE",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "x-csrf-token": payload.csrfToken },
      });
      if (response.status === 401) {
        router.replace("/login?returnTo=%2Fsessions");
        return;
      }
      if (response.status !== 204) {
        throw new RevokeFailure(parseProblem(await responseJson(response), revokeFallback));
      }
      focusSuccess.current = true;
      setConfirmation(null);
      setSuccess(all ? "Diğer cihazlardan çıkış yapıldı." : "Çıkış yapıldı.");
      await load(true);
    } catch (error) {
      throw new RevokeFailure(revokeProblemOf(error));
    } finally {
      setPending(false);
    }
  };

  if (loading && !payload) return <LoadingList label="Cihazlar yükleniyor" rows={2} />;

  if (problem) {
    return (
      <RetryableError
        detail={problem.detail}
        onRetry={() => void load()}
        pending={loading}
        title={problem.title}
      />
    );
  }

  const sessions = payload?.sessions ?? [];
  const otherCount = sessions.filter((session) => !session.current).length;
  const confirmationTitle = shownConfirmation?.kind === "all" ? "Diğer cihazlardan çıkış yap" : "Çıkış yap";

  return (
    <>
      {success ? <PageNotice ref={successFeedback} tone="positive" title={success} /> : null}
      {actionProblem ? <Notice title={actionProblem.title} tone="danger">{actionProblem.detail}</Notice> : null}
      {sessions.length > 0 ? (
        <section aria-label="Oturum açık cihazlar">
          <SettingsGroup>
            {sessions.map((session) => (
              <DeviceRow key={session.reference ?? "current"} onOpen={openDevice} pending={pending} session={session} />
            ))}
          </SettingsGroup>
        </section>
      ) : (
        <EmptyState icon={MonitorSmartphone} title="Oturum açık cihaz yok" />
      )}
      {otherCount > 0 ? (
        <SettingsGroup>
          <SettingsRow
            disabled={pending}
            icon={<LogOut aria-hidden="true" />}
            onPress={(event) => {
              rowTrigger.current = event.currentTarget;
              openConfirmation({ kind: "all", skyApp: sessions.some((session) => session.app) });
            }}
            title="Diğer cihazlardan çıkış yap"
            tone="danger"
          />
        </SettingsGroup>
      ) : null}
      {opened ? (
        <DeviceDialog
          onDismiss={closeDialogs}
          onRevoke={() => {
            if (opened.reference) openConfirmation({ kind: "one", reference: opened.reference, deviceName: deviceName(opened) });
          }}
          session={opened}
        />
      ) : null}
      <ConfirmDialog
        open={confirmation !== null}
        onOpenChange={(open) => { if (!open) closeDialogs(); }}
        title={confirmationTitle}
        description={shownConfirmation?.kind === "one"
          ? <span className="wrap-anywhere">{shownConfirmation.deviceName}</span>
          : shownConfirmation?.skyApp ? "SkyApp’ten de çıkış yapılır." : undefined}
        actionLabel={confirmationTitle}
        stallMessage="Yanıt gelmedi. Sonucu listeden kontrol et."
        destructive
        pending={pending}
        onAction={revoke}
        failureMessage={(error) => {
          const problem = revokeProblemOf(error);
          return <><strong>{problem.title}</strong> {problem.detail}</>;
        }}
        onLateFailure={(error) => setActionProblem(revokeProblemOf(error))}
      />
    </>
  );
}

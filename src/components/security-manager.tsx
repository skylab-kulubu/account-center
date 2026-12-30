"use client";

import { Fingerprint, KeyRound, Plus, Smartphone } from "lucide-react";
import { Button, DialogFooter, Notice } from "@skylab-kulubu/skylcn-ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PasskeyAddDialog } from "@/components/security-passkey-dialog";
import { PasswordForm } from "@/components/security-password-form";
import {
  createdDay,
  FeedbackAlert,
  feedbackFor,
  formattedCreatedAt,
  loginPath,
  PageNotice,
  parseSecurityPayload,
  sharedCopy,
  useWaitSeconds,
} from "@/components/security-shared";
import type { Feedback, SecurityCredentialRow, SecurityPayload } from "@/components/security-shared";
import { TotpSetupWizard } from "@/components/security-totp-wizard";
import { DangerTextButton, SettingsGroup, SettingsRow } from "@/components/settings";
import { useSudo } from "@/components/sudo-provider";
import { TaskBody, TaskDetails, TaskDialog } from "@/components/task-dialog";
import { ActionProgress, LoadingList, RetryableError } from "@/components/ui-states";
import { responseJson, runWithSudo, securityRequest } from "@/lib/security-client";
import { webauthnCreateSupported } from "@/lib/webauthn";

const RETURN_TO = "/security";

export const securityCopy = {
  loading: "Güvenlik ayarları yükleniyor",
  loadFailed: { title: "Güvenlik ayarları yüklenemedi", detail: "Biraz sonra yeniden dene." },
  contract: { title: "Güvenlik ayarları yüklenemedi", detail: "Sayfayı yenile." },
  password: {
    change: "Parolayı değiştir",
    set: "Parola belirle",
  },
  totp: {
    title: "Doğrulama uygulaması",
    add: "Doğrulama uygulaması ekle",
    kind: "Doğrulama uygulaması",
  },
  passkeys: {
    title: "Passkey’ler",
    emptyHint: "Parmak izi, yüz tanıma ya da cihaz kilidiyle giriş.",
    add: "Passkey ekle",
    unsupported: "Bu tarayıcı passkey desteklemiyor; başka bir tarayıcı dene.",
    kind: "Passkey",
  },
  credential: {
    added: "Eklendi",
    use: "Kullanım",
  },
  remove: {
    button: "Kaldır",
    title: (kind: string) => `${kind} kaldırılsın mı?`,
    passkeyEffect: (label: string) => `“${label}” ile artık giriş yapamazsın.`,
    lastTotpEffect: "Parolayla girişte artık kod istenmez.",
    /** Another verification app stays, so the password sign-in still asks for a code. */
    totpEffect: (label: string) => `“${label}” kodları artık girişte geçmez.`,
    lastPasskey: "Bu son passkey’in ve parolan yok. Bundan sonra e-postana gelen kodla girersin.",
    confirm: "Kaldır",
    removed: (kind: string) => `${kind} kaldırıldı.`,
    notFound: "Bu yöntem zaten kaldırılmış.",
  },
} as const;

const transportLabels: Record<string, string> = {
  internal: "Bu cihaz",
  hybrid: "Telefon / QR",
  usb: "USB",
  nfc: "NFC",
  ble: "Bluetooth",
  "smart-card": "Akıllı kart",
};

type Flow =
  | { kind: "password" }
  | { kind: "totp" }
  | { kind: "passkey" }
  /** One credential's details; its removal starts here and asks again (`remove`). */
  | { kind: "credential" | "remove"; section: CredentialSection; credential: SecurityCredentialRow };

type CredentialSection = "totp" | "passkeys";

type PageNoticeState = { tone: "positive" | "warning"; title: string; detail: string };

function credentialName(row: SecurityCredentialRow, fallback: string) {
  return row.label?.trim() || fallback;
}

function transportsDescription(row: SecurityCredentialRow) {
  const names = (row.transports ?? []).map((transport) => transportLabels[transport] ?? transport);
  return names.length > 0 ? names.join(" · ") : null;
}

/** What one verification app or passkey is, and the way to remove it. */
function CredentialDialog({
  section,
  credential,
  onDismiss,
  onRemove,
}: {
  section: CredentialSection;
  credential: SecurityCredentialRow;
  onDismiss: () => void;
  onRemove: () => void;
}) {
  const added = createdDay(credential.createdAt);
  const use = transportsDescription(credential);
  return (
    <TaskDialog onDismiss={onDismiss} title={credentialName(credential, securityCopy[section].kind)}>
      <TaskBody>
        <TaskDetails
          items={[
            ...(added ? [{ label: securityCopy.credential.added, value: added }] : []),
            ...(use ? [{ label: securityCopy.credential.use, value: use }] : []),
          ]}
        />
      </TaskBody>
      <DialogFooter>
        <DangerTextButton onClick={onRemove} type="button">{securityCopy.remove.button}</DangerTextButton>
      </DialogFooter>
    </TaskDialog>
  );
}

function RemoveDialog({
  section,
  credential,
  payload,
  pending,
  feedback,
  waitSeconds,
  onCancel,
  onConfirm,
}: {
  section: CredentialSection;
  credential: SecurityCredentialRow;
  payload: SecurityPayload;
  pending: boolean;
  feedback: Feedback | null;
  waitSeconds: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const kind = securityCopy[section].kind;
  const name = credentialName(credential, kind);
  const effect = section === "passkeys"
    ? securityCopy.remove.passkeyEffect(name)
    : payload.totp.length === 1 ? securityCopy.remove.lastTotpEffect : securityCopy.remove.totpEffect(name);
  const lastPasskeyWithoutPassword = section === "passkeys" &&
    !payload.password &&
    payload.passkeys.length === 1;
  return (
    <TaskDialog
      description={effect}
      onDismiss={onCancel}
      pending={pending}
      title={securityCopy.remove.title(kind)}
    >
      <TaskBody>
        {lastPasskeyWithoutPassword ? (
          <Notice role="note" tone="warning">{securityCopy.remove.lastPasskey}</Notice>
        ) : null}
        <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
      </TaskBody>
      <DialogFooter>
        <Button type="button" disabled={pending} onClick={onCancel} size="lg" variant="ghost">
          Vazgeç
        </Button>
        <Button type="button" disabled={pending || waitSeconds > 0} onClick={onConfirm} size="lg" variant="destructive">
          {pending ? <ActionProgress label="Kaldırılıyor" /> : securityCopy.remove.confirm}
        </Button>
      </DialogFooter>
    </TaskDialog>
  );
}

/**
 * The security page: password, verification app and passkeys, all changed
 * in place through `/api/account/security/*` behind Sudo mode. The list is
 * always re-read from the server after a change; the server's inventory,
 * not the answer of a mutation, is what the page shows.
 */
export function SecurityManager() {
  const router = useRouter();
  const { ensureSudo, invalidateSudo } = useSudo();
  const [payload, setPayload] = useState<SecurityPayload | null>(null);
  const [problem, setProblem] = useState<{ title: string; detail: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [notice, setNotice] = useState<PageNoticeState | null>(null);
  const [removePending, setRemovePending] = useState(false);
  const [removeFeedback, setRemoveFeedback] = useState<Feedback | null>(null);
  const removeWait = useWaitSeconds(removeFeedback);
  const firstLoadStarted = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const focusNotice = useRef(false);

  const onAuthenticationRequired = useCallback(() => {
    router.replace(loginPath(RETURN_TO));
  }, [router]);

  const load = useCallback(async (preserve = false) => {
    if (!preserve) setLoading(true);
    setProblem(null);
    try {
      const response = await fetch("/api/account/security", { cache: "no-store", credentials: "same-origin" });
      const body = await responseJson(response);
      if (response.status === 401) {
        onAuthenticationRequired();
        return;
      }
      if (!response.ok) {
        setProblem({
          title: securityCopy.loadFailed.title,
          detail: typeof (body as { detail?: unknown } | null)?.detail === "string"
            ? String((body as { detail: string }).detail)
            : securityCopy.loadFailed.detail,
        });
        return;
      }
      const parsed = parseSecurityPayload(body);
      if (!parsed) {
        setProblem(securityCopy.contract);
        return;
      }
      setPayload(parsed);
    } catch {
      setProblem(securityCopy.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [onAuthenticationRequired]);

  useEffect(() => {
    if (firstLoadStarted.current) return;
    firstLoadStarted.current = true;
    void load();
  }, [load]);

  useEffect(() => {
    if (!focusNotice.current || !notice) return;
    focusNotice.current = false;
    noticeRef.current?.focus();
  }, [notice]);

  const openFlow = useCallback(async (next: Flow, element: HTMLElement) => {
    trigger.current = element;
    setNotice(null);
    if (next.kind === "password" || next.kind === "totp") {
      // Sudo mode comes first so the form only appears for a person who just proved it is them.
      const verified = await ensureSudo();
      if (!verified) return;
    }
    setFlow(next);
  }, [ensureSudo]);

  const closeFlow = useCallback(() => {
    setFlow(null);
    setRemoveFeedback(null);
    const element = trigger.current;
    trigger.current = null;
    queueMicrotask(() => {
      if (element?.isConnected) element.focus();
    });
  }, []);

  const finishFlow = useCallback(async (message: string) => {
    setFlow(null);
    setRemoveFeedback(null);
    focusNotice.current = true;
    setNotice({ tone: "positive", title: message, detail: "" });
    trigger.current = null;
    await load(true);
  }, [load]);

  const remove = async () => {
    if (!flow || flow.kind !== "remove" || !payload || removePending) return;
    const { credential, section } = flow;
    setRemovePending(true);
    setRemoveFeedback(null);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({
          method: "DELETE",
          path: `/api/account/security/credentials/${encodeURIComponent(credential.reference)}`,
          csrfToken: payload.csrfToken,
        }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        await finishFlow(securityCopy.remove.removed(section === "totp" ? securityCopy.totp.kind : securityCopy.passkeys.kind));
        return;
      }
      const next = feedbackFor(outcome, (error, detail) => {
        if (error === "credential_not_found") return { tone: "warning", detail: detail || securityCopy.remove.notFound };
        return null;
      }, onAuthenticationRequired);
      if (next === "reload-csrf") {
        setRemoveFeedback({ tone: "warning", detail: sharedCopy.csrfRenewed });
        await load(true);
        return;
      }
      setRemoveFeedback(next);
      if (outcome.kind === "error" && outcome.status === 404) await load(true);
    } catch {
      setRemoveFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      setRemovePending(false);
    }
  };

  if (loading && !payload) return <LoadingList label={securityCopy.loading} />;

  if (problem || !payload) {
    return (
      <RetryableError
        detail={problem?.detail ?? securityCopy.loadFailed.detail}
        onRetry={() => void load()}
        pending={loading}
        title={problem?.title ?? securityCopy.loadFailed.title}
      />
    );
  }

  // Rendered only after the browser fetched the inventory, so the probe never disagrees with server markup.
  const createSupported = webauthnCreateSupported();
  const totpLabels = payload.totp.map((row) => row.label ?? "").filter(Boolean);
  const passkeyLabels = payload.passkeys.map((row) => row.label ?? "").filter(Boolean);
  const csrfRenewed = async () => {
    invalidateSudo();
    await load(true);
  };

  const credentialRows = (section: CredentialSection, icon: React.ReactNode) =>
    payload[section].map((credential) => (
      <SettingsRow
        detail={formattedCreatedAt(credential.createdAt)}
        icon={icon}
        key={credential.reference}
        onPress={(event) => void openFlow({ kind: "credential", section, credential }, event.currentTarget)}
        title={credentialName(credential, securityCopy[section].kind)}
      />
    ));
  const addTotp = (
    <SettingsRow
      icon={<Plus aria-hidden="true" />}
      onPress={(event) => void openFlow({ kind: "totp" }, event.currentTarget)}
      title={securityCopy.totp.add}
      tone="action"
    />
  );
  const addPasskey = (
    <SettingsRow
      detail={!createSupported ? securityCopy.passkeys.unsupported : payload.passkeys.length === 0 ? securityCopy.passkeys.emptyHint : undefined}
      disabled={!createSupported}
      icon={<Plus aria-hidden="true" />}
      onPress={(event) => void openFlow({ kind: "passkey" }, event.currentTarget)}
      title={securityCopy.passkeys.add}
      tone="action"
    />
  );

  return (
    <>
      {notice ? <PageNotice ref={noticeRef} tone={notice.tone} title={notice.title} detail={notice.detail} /> : null}

      <SettingsGroup>
        <SettingsRow
          icon={<KeyRound aria-hidden="true" />}
          onPress={(event) => void openFlow({ kind: "password" }, event.currentTarget)}
          title={payload.password ? securityCopy.password.change : securityCopy.password.set}
        />
        {/* What the person does not have yet is one row to add it, not a group that says it is empty */}
        {payload.totp.length === 0 ? addTotp : null}
        {payload.passkeys.length === 0 ? addPasskey : null}
      </SettingsGroup>

      {payload.totp.length > 0 ? (
        <SettingsGroup title={securityCopy.totp.title}>
          {credentialRows("totp", <Smartphone aria-hidden="true" />)}
          {addTotp}
        </SettingsGroup>
      ) : null}

      {payload.passkeys.length > 0 ? (
        <SettingsGroup title={securityCopy.passkeys.title}>
          {credentialRows("passkeys", <Fingerprint aria-hidden="true" />)}
          {addPasskey}
        </SettingsGroup>
      ) : null}

      {flow?.kind === "password" ? (
        <PasswordForm
          csrfToken={payload.csrfToken}
          hasPassword={payload.password}
          ensureSudo={ensureSudo}
          onDone={(message) => void finishFlow(message)}
          onCancel={closeFlow}
          onCsrfRenewed={csrfRenewed}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}
      {flow?.kind === "totp" ? (
        <TotpSetupWizard
          csrfToken={payload.csrfToken}
          ensureSudo={ensureSudo}
          existingLabels={totpLabels}
          onDone={(message) => void finishFlow(message)}
          onCancel={closeFlow}
          onCsrfRenewed={csrfRenewed}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}
      {flow?.kind === "passkey" ? (
        <PasskeyAddDialog
          csrfToken={payload.csrfToken}
          ensureSudo={ensureSudo}
          existingLabels={passkeyLabels}
          onDone={(message) => void finishFlow(message)}
          onDismiss={closeFlow}
          onCsrfRenewed={csrfRenewed}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}
      {flow?.kind === "credential" ? (
        <CredentialDialog
          credential={flow.credential}
          onDismiss={closeFlow}
          onRemove={() => setFlow({ ...flow, kind: "remove" })}
          section={flow.section}
        />
      ) : null}
      {flow?.kind === "remove" ? (
        <RemoveDialog
          credential={flow.credential}
          section={flow.section}
          payload={payload}
          pending={removePending}
          feedback={removeFeedback}
          waitSeconds={removeWait}
          onCancel={closeFlow}
          onConfirm={() => void remove()}
        />
      ) : null}
    </>
  );
}

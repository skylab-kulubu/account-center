"use client";

import { Button, Field, Input, Notice, Tab, Tabs, TabsList, TabsPanel } from "@skylab-kulubu/skylcn-ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { soleFieldClass, TaskBody, TaskDialog } from "@/components/task-dialog";
import { ActionProgress } from "@/components/ui-states";
import {
  serializeAssertion,
  toPublicKeyRequestOptions,
  webauthnSupported,
} from "@/lib/webauthn";
import type { AssertionOptionsJson } from "@/lib/webauthn";

export type SudoMethod = "password" | "passkey" | "totp" | "email-code";
export type SudoProofMethod = SudoMethod | "reauth";

/** What the dialog reports when the server accepted a proof. */
export type SudoVerification = {
  method: SudoProofMethod;
  expiresAt: string;
};

type MethodsPayload = {
  methods: SudoMethod[];
  fallback: "microsoft" | null;
  active: { method: SudoProofMethod; expiresAt: string } | null;
  csrfToken: string;
};

type Feedback = {
  tone: "danger" | "warning";
  detail: string;
  /** Seconds the person must wait before another attempt (lockout or rate limit). */
  retryAfter?: number;
};

const methodOrder: SudoMethod[] = ["password", "passkey", "totp", "email-code"];
const tabLabels: Record<SudoMethod, string> = {
  password: "Parola",
  passkey: "Passkey",
  totp: "Doğrulama kodu",
  "email-code": "E-posta kodu",
};

const copy = {
  loading: "Yükleniyor",
  methodsUnavailable: "Doğrulama yöntemleri yüklenemedi. Yeniden dene.",
  network: "Bağlantı kurulamadı. Yeniden dene.",
  unexpected: "Doğrulama tamamlanamadı. Yeniden dene.",
  csrfRenewed: "Doğrulama tamamlanamadı. Yeniden dene.",
  passkeyUnsupported: "Bu tarayıcı passkey desteklemiyor; başka bir yöntem seç.",
  passkeyCancelled: "Passkey ile doğrulanmadı. Yeniden dene.",
  passkeyFailed: "Passkey ile doğrulanamadı. Yeniden dene.",
  locked: "Hesabın geçici olarak kilitlendi.",
  disabled: "Hesabın kapalı. Yönetim ekibine yaz.",
  tooMany: "Çok fazla deneme yaptın.",
  waitPrefix: "Yeniden denemek için bekle:",
  fallbackLead: "Hesabında parola, passkey ya da doğrulama uygulaması yok.",
} as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMethod(value: unknown): value is SudoMethod {
  return typeof value === "string" && (methodOrder as string[]).includes(value);
}

function validIsoDate(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
}

function parseMethods(value: unknown): MethodsPayload | null {
  if (
    !isObject(value) ||
    !Array.isArray(value.methods) ||
    !value.methods.every(isMethod) ||
    new Set(value.methods).size !== value.methods.length ||
    (value.fallback !== null && value.fallback !== "microsoft") ||
    typeof value.csrfToken !== "string" ||
    value.csrfToken.length < 1 ||
    value.csrfToken.length > 128
  ) return null;
  let active: MethodsPayload["active"] = null;
  if (value.active !== null) {
    if (
      !isObject(value.active) ||
      !(isMethod(value.active.method) || value.active.method === "reauth") ||
      !validIsoDate(value.active.expiresAt)
    ) return null;
    active = { method: value.active.method as SudoProofMethod, expiresAt: value.active.expiresAt };
  }
  const methods = methodOrder.filter((method) => (value.methods as SudoMethod[]).includes(method));
  return { methods, fallback: value.fallback, active, csrfToken: value.csrfToken };
}

function parseVerification(value: unknown, method: SudoMethod): SudoVerification | null {
  if (!isObject(value) || value.method !== method || !validIsoDate(value.expiresAt)) return null;
  return { method, expiresAt: value.expiresAt };
}

function parseAssertionOptions(value: unknown): AssertionOptionsJson | null {
  if (
    !isObject(value) ||
    typeof value.challenge !== "string" ||
    typeof value.rpId !== "string" ||
    !Array.isArray(value.allowCredentials) ||
    !["required", "preferred", "discouraged"].includes(String(value.userVerification)) ||
    (value.timeout !== undefined && typeof value.timeout !== "number")
  ) return null;
  const allowCredentials: AssertionOptionsJson["allowCredentials"] = [];
  for (const credential of value.allowCredentials) {
    if (
      !isObject(credential) ||
      credential.type !== "public-key" ||
      typeof credential.id !== "string" ||
      (credential.transports !== undefined &&
        (!Array.isArray(credential.transports) || !credential.transports.every((item) => typeof item === "string")))
    ) return null;
    allowCredentials.push({
      type: "public-key",
      id: credential.id,
      ...(credential.transports ? { transports: credential.transports as string[] } : {}),
    });
  }
  return {
    challenge: value.challenge,
    rpId: value.rpId,
    allowCredentials,
    userVerification: value.userVerification as AssertionOptionsJson["userVerification"],
    ...(typeof value.timeout === "number" ? { timeout: value.timeout } : {}),
  };
}

function detailOf(body: unknown, fallback: string) {
  return isObject(body) && typeof body.detail === "string" && body.detail.length > 0 && body.detail.length <= 512
    ? body.detail
    : fallback;
}

function retryAfterOf(body: unknown, response: Response) {
  if (isObject(body) && typeof body.retryAfter === "number" && Number.isFinite(body.retryAfter) && body.retryAfter > 0) {
    return Math.min(Math.ceil(body.retryAfter), 24 * 60 * 60);
  }
  const header = response.headers.get("retry-after");
  return header && /^\d{1,6}$/.test(header) ? Number(header) : undefined;
}

async function responseJson(response: Response) {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

function loginPath(returnTo: string) {
  return `/login?returnTo=${encodeURIComponent(returnTo)}`;
}

function formatWait(seconds: number) {
  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return `${minutes} dakika`;
  }
  return `${seconds} saniye`;
}

type SudoDialogProps = {
  /** Same-origin path to return to after the Microsoft fallback; the server allowlists it. */
  returnTo: string;
  onVerified: (verification: SudoVerification) => void;
  onDismiss: () => void;
  title?: string;
  description?: string;
};

/**
 * Sudo mode step-up: the person proves it is them with their password, a
 * passkey or a verification code before a sensitive action. Only the methods
 * the person actually has appear as tabs; with none, the dialog offers the
 * Microsoft re-authentication. Secrets are posted once and never kept.
 */
export function SudoDialog({
  returnTo,
  onVerified,
  onDismiss,
  title = "Kimliğini doğrula",
  description,
}: SudoDialogProps) {
  const router = useRouter();
  const [methods, setMethods] = useState<MethodsPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SudoMethod | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const emailInput = useRef<HTMLInputElement>(null);
  const loadStarted = useRef(false);
  const verified = useRef(false);
  /** The first panel focuses its control; after a tab switch focus stays on the tab list. */
  const [autoFocusPanel, setAutoFocusPanel] = useState(true);

  const finish = useCallback((verification: SudoVerification) => {
    if (verified.current) return;
    verified.current = true;
    setPassword("");
    setCode("");
    onVerified(verification);
  }, [onVerified]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/account/sudo/methods", { cache: "no-store", credentials: "same-origin" });
      const body = await responseJson(response);
      if (response.status === 401) {
        router.replace(loginPath(returnTo));
        return;
      }
      if (!response.ok) {
        setLoadError(detailOf(body, copy.methodsUnavailable));
        return;
      }
      const parsed = parseMethods(body);
      if (!parsed) {
        setLoadError(copy.methodsUnavailable);
        return;
      }
      if (parsed.active && Date.parse(parsed.active.expiresAt) - Date.now() > 15_000) {
        finish({ method: parsed.active.method, expiresAt: parsed.active.expiresAt });
        return;
      }
      setMethods(parsed);
      setTab((current) => (current && parsed.methods.includes(current) ? current : parsed.methods[0] ?? null));
    } catch {
      setLoadError(copy.network);
    } finally {
      setLoading(false);
    }
  }, [finish, returnTo, router]);

  useEffect(() => {
    if (loadStarted.current) return;
    loadStarted.current = true;
    void load();
  }, [load]);

  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = window.setTimeout(() => setWaitSeconds((current) => Math.max(0, current - 1)), 1_000);
    return () => window.clearTimeout(timer);
  }, [waitSeconds]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((current) => Math.max(0, current - 1)), 1_000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  useEffect(() => {
    if (emailSent && !pending) emailInput.current?.focus();
  }, [emailSent, pending]);

  const fail = useCallback((next: Feedback) => {
    setFeedback(next);
    if (next.retryAfter) setWaitSeconds(next.retryAfter);
  }, []);

  /** Shared handling of a proof answer: finishes on success, otherwise explains the rejection. */
  const handleProofResponse = useCallback(async (response: Response, method: SudoMethod) => {
    const body = await responseJson(response);
    if (response.ok) {
      const verification = parseVerification(body, method);
      if (!verification) {
        fail({ tone: "danger", detail: copy.unexpected });
        return;
      }
      finish(verification);
      return;
    }
    const error = isObject(body) && typeof body.error === "string" ? body.error : "";
    if (response.status === 401 && error === "authentication_required") {
      router.replace(loginPath(returnTo));
      return;
    }
    if (response.status === 403) {
      if (error === "disabled") {
        // The account is disabled; no proof can succeed and the methods have not changed.
        fail({ tone: "danger", detail: detailOf(body, copy.disabled) });
        return;
      }
      fail({ tone: "warning", detail: copy.csrfRenewed });
      await load();
      return;
    }
    if (response.status === 423) {
      fail({ tone: "danger", detail: detailOf(body, copy.locked), retryAfter: retryAfterOf(body, response) });
      return;
    }
    if (response.status === 429) {
      fail({ tone: "warning", detail: detailOf(body, copy.tooMany), retryAfter: retryAfterOf(body, response) });
      return;
    }
    if (error === "challenge_expired" && method === "email-code") setEmailSent(false);
    if (response.status === 400 && error === "method_unavailable") {
      setEmailSent(false);
      fail({ tone: "warning", detail: detailOf(body, copy.unexpected) });
      await load();
      return;
    }
    fail({ tone: response.status === 401 ? "danger" : "warning", detail: detailOf(body, copy.unexpected) });
  }, [fail, finish, load, returnTo, router]);

  const post = useCallback((path: string, csrfToken: string, body?: unknown) => fetch(path, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      "x-csrf-token": csrfToken,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), []);

  const submitSecret = async (event: FormEvent<HTMLFormElement>, method: "password" | "totp" | "email-code") => {
    event.preventDefault();
    if (!methods || pending || waitSeconds > 0) return;
    const payload = method === "password"
      ? { password }
      : { code: code.replace(/\s+/g, "") };
    if ((method === "password" && payload.password === "") || (method === "totp" && !/^\d{4,10}$/.test(String(payload.code))) || (method === "email-code" && !/^\d{6}$/.test(String(payload.code)))) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      const response = await post(`/api/account/sudo/${method === "email-code" ? "email-code/verify" : method}`, methods.csrfToken, payload);
      setPassword("");
      setCode("");
      await handleProofResponse(response, method);
    } catch {
      fail({ tone: "warning", detail: copy.network });
    } finally {
      setPending(false);
    }
  };

  const sendEmailCode = async () => {
    if (!methods || pending || waitSeconds > 0 || resendSeconds > 0) return;
    setPending(true);
    setFeedback(null);
    try {
      const response = await post("/api/account/sudo/email-code/send", methods.csrfToken, {});
      if (!response.ok) { await handleProofResponse(response, "email-code"); return; }
      const body = await responseJson(response);
      if (!isObject(body) || !validIsoDate(body.expiresAt)) { fail({ tone: "warning", detail: copy.unexpected }); return; }
      setEmailSent(true);
      setCode("");
      setResendSeconds(60);
    } catch {
      fail({ tone: "warning", detail: copy.network });
    } finally {
      setPending(false);
    }
  };

  const runPasskey = async () => {
    if (!methods || pending || waitSeconds > 0) return;
    if (!webauthnSupported()) {
      fail({ tone: "warning", detail: copy.passkeyUnsupported });
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      const optionsResponse = await post("/api/account/sudo/webauthn/options", methods.csrfToken);
      if (!optionsResponse.ok) {
        await handleProofResponse(optionsResponse, "passkey");
        return;
      }
      const options = parseAssertionOptions(await responseJson(optionsResponse));
      if (!options) {
        fail({ tone: "danger", detail: copy.passkeyFailed });
        return;
      }
      let credential: Credential | null;
      try {
        credential = await navigator.credentials.get({ publicKey: toPublicKeyRequestOptions(options) });
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        fail({
          tone: "warning",
          detail: name === "NotAllowedError" || name === "AbortError" ? copy.passkeyCancelled : copy.passkeyFailed,
        });
        return;
      }
      if (!credential || !(credential instanceof PublicKeyCredential)) {
        fail({ tone: "warning", detail: copy.passkeyCancelled });
        return;
      }
      const assertion = serializeAssertion(credential);
      const response = await post("/api/account/sudo/webauthn/verify", methods.csrfToken, { assertion });
      await handleProofResponse(response, "passkey");
    } catch {
      fail({ tone: "warning", detail: copy.network });
    } finally {
      setPending(false);
    }
  };

  const selectTab = (next: SudoMethod) => {
    setAutoFocusPanel(false);
    setTab(next);
    setFeedback(null);
  };

  const busy = pending || waitSeconds > 0;
  const submitButton = (ready: boolean) => (
    <Button className="w-full" type="submit" disabled={busy || !ready} size="lg" variant="solid">
      {pending ? <ActionProgress label="Doğrulanıyor" /> : "Doğrula"}
    </Button>
  );
  /** The proof at Microsoft: the only one for an account without its own methods, the last choice for the rest. */
  const microsoft = (csrfToken: string, variant: "solid" | "ghost") => (
    <form action="/api/account/sudo/reauthenticate" method="post">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <Button className="w-full" type="submit" disabled={pending} size="lg" variant={variant}>
        YTÜ hesabıyla doğrula
      </Button>
    </form>
  );
  const panel = (method: SudoMethod) => {
    if (method === "password") {
      return (
        <form className="flex flex-col gap-4" onSubmit={(event) => void submitSecret(event, "password")}>
          <Field className={soleFieldClass} label="Parola">
            <Input
              name="password"
              type="password"
              autoComplete="current-password"
              autoFocus={autoFocusPanel}
              required
              maxLength={1_024}
              disabled={busy}
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
          </Field>
          {submitButton(password.length > 0)}
        </form>
      );
    }
    if (method === "totp") {
      return (
        <form className="flex flex-col gap-4" onSubmit={(event) => void submitSecret(event, "totp")}>
          <Field className={soleFieldClass} description="Doğrulama uygulamandaki kod." label="Doğrulama kodu">
            <Input
              name="code"
              type="text"
              inputMode="numeric"
              pattern="[0-9 ]*"
              autoComplete="one-time-code"
              autoFocus={autoFocusPanel}
              required
              maxLength={12}
              disabled={busy}
              value={code}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
          </Field>
          {submitButton(/^\d{4,10}$/.test(code.replace(/\s+/g, "")))}
        </form>
      );
    }
    if (method === "email-code") {
      return (
        <div className="flex flex-col gap-3">
          {emailSent ? (
            <>
              <p className="text-sm text-muted-foreground" role="status">Kod birincil e-posta adresine gönderildi; 10 dakika geçerli.</p>
              <form className="flex flex-col gap-4" onSubmit={(event) => void submitSecret(event, "email-code")}>
                <Field className={soleFieldClass} description="Kodu kimseyle paylaşma." label="E-postadaki kod">
                  <Input
                    ref={emailInput}
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={20}
                    required
                    disabled={busy}
                    value={code}
                    onChange={(event) => setCode(event.currentTarget.value)}
                  />
                </Field>
                {submitButton(/^\d{6}$/.test(code.replace(/\s+/g, "")))}
              </form>
            </>
          ) : <p className="text-sm text-muted-foreground">Kod birincil e-posta adresine gider.</p>}
          <Button
            className="w-full"
            type="button"
            disabled={busy || resendSeconds > 0}
            onClick={() => void sendEmailCode()}
            size="lg"
            variant={emailSent ? "ghost" : "solid"}
          >
            {pending ? <ActionProgress label="Kod gönderiliyor" /> : emailSent
              ? `Yeniden kod gönder${resendSeconds > 0 ? ` (${resendSeconds} saniye)` : ""}` : "E-postama kod gönder"}
          </Button>
        </div>
      );
    }
    return (
      <Button className="w-full" type="button" autoFocus={autoFocusPanel} disabled={busy} onClick={() => void runPasskey()} size="lg" variant="solid">
        {pending ? <ActionProgress label="Passkey bekleniyor" /> : "Passkey ile doğrula"}
      </Button>
    );
  };

  return (
    <TaskDialog description={description} onDismiss={onDismiss} pending={pending} title={title}>
      <TaskBody>
        {loading ? (
          <div className="flex justify-center py-8 text-sm text-muted-foreground">
            <ActionProgress label={copy.loading} />
          </div>
        ) : loadError ? (
          <>
            <Notice role="alert" tone="danger">{loadError}</Notice>
            <Button className="w-full" type="button" onClick={() => void load()} size="lg" variant="solid">
              Yeniden dene
            </Button>
          </>
        ) : methods && methods.methods.length === 0 ? (
          <>
            <p className="text-sm">{copy.fallbackLead}</p>
            {methods.fallback === "microsoft"
              ? microsoft(methods.csrfToken, "solid")
              : <p className="text-sm text-muted-foreground">Yönetim ekibine yaz.</p>}
          </>
        ) : methods && tab ? (
          <>
            <Tabs onValueChange={(next) => selectTab(next as SudoMethod)} value={tab}>
              <TabsList activateOnFocus aria-label="Doğrulama yöntemi">
                {methods.methods.map((method) => (
                  <Tab className="data-active:font-medium data-active:text-foreground" disabled={pending} key={method} value={method}>{tabLabels[method]}</Tab>
                ))}
              </TabsList>
              {feedback ? (
                <Notice className="mt-4" role="alert" tone={feedback.tone}>
                  {feedback.detail}
                  {waitSeconds > 0 ? ` ${copy.waitPrefix} ${formatWait(waitSeconds)}.` : null}
                </Notice>
              ) : null}
              {methods.methods.map((method) => (
                <TabsPanel key={method} value={method}>{method === tab ? panel(method) : null}</TabsPanel>
              ))}
            </Tabs>
            {methods.fallback === "microsoft" ? microsoft(methods.csrfToken, "ghost") : null}
          </>
        ) : null}
      </TaskBody>
    </TaskDialog>
  );
}

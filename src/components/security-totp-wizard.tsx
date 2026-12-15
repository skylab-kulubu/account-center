"use client";

import { Button, DialogFooter, Field, Input } from "@skylab-kulubu/skylcn-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { QrCode } from "@/components/qr-code";
import { FeedbackAlert, feedbackFor, fieldError, sharedCopy, useWaitSeconds } from "@/components/security-shared";
import type { Feedback } from "@/components/security-shared";
import { TaskBody, TaskDialog, taskFormClass } from "@/components/task-dialog";
import { ActionProgress } from "@/components/ui-states";
import { MAX_CREDENTIAL_LABEL_LENGTH, normalizeLabel } from "@/lib/labels";
import { groupSecret, isObject, runWithSudo, securityRequest } from "@/lib/security-client";
import type { EnsureSudo } from "@/lib/security-client";

const MAX_LABEL_LENGTH = MAX_CREDENTIAL_LABEL_LENGTH;
const TOTP_CODE = /^\d{4,10}$/;

export type TotpSetup = {
  setupHandle: string;
  secret: string;
  otpauthUri: string;
  expiresAt: string;
  policy: { digits: number; period: number; algorithm: string };
};

export const totpCopy = {
  title: "Doğrulama uygulaması ekle",
  effect: "Parolayla girişte kod da istenir.",
  starting: "Kurulum hazırlanıyor",
  scan: "Doğrulama uygulamanla bu QR kodu tara.",
  manualLead: "Kurulum anahtarı:",
  qrLabel: "Doğrulama uygulaması kurulumu için QR kodu",
  labelHint: "Örneğin “Telefon”.",
  codeHint: (digits: number) => `${digits} haneli`,
  added: "Doğrulama uygulaması eklendi.",
  expired: "Kurulumun süresi doldu; baştan başla.",
  restart: "Baştan başla",
  duplicate: "Bu adda bir doğrulama uygulaması var; başka bir ad seç.",
  setupFailed: "Kurulum başlatılamadı. Yeniden dene.",
} as const;

function parseSetup(value: unknown): TotpSetup | null {
  if (
    !isObject(value) ||
    typeof value.setupHandle !== "string" ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(value.setupHandle) ||
    typeof value.secret !== "string" ||
    !/^[A-Z2-7]{16,128}={0,6}$/.test(value.secret) ||
    typeof value.otpauthUri !== "string" ||
    !value.otpauthUri.startsWith("otpauth://totp/") ||
    value.otpauthUri.length > 2_048 ||
    typeof value.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(value.expiresAt)) ||
    !isObject(value.policy) ||
    (value.policy.digits !== 6 && value.policy.digits !== 8) ||
    typeof value.policy.period !== "number" ||
    typeof value.policy.algorithm !== "string"
  ) return null;
  return {
    setupHandle: value.setupHandle,
    secret: value.secret,
    otpauthUri: value.otpauthUri,
    expiresAt: value.expiresAt,
    policy: { digits: value.policy.digits, period: value.policy.period, algorithm: value.policy.algorithm },
  };
}

const expiryFormatter = new Intl.DateTimeFormat("tr-TR", { timeStyle: "short", timeZone: "Europe/Istanbul" });

type TotpSetupWizardProps = {
  csrfToken: string;
  ensureSudo: EnsureSudo;
  existingLabels: string[];
  onDone: (message: string) => void;
  onCancel: () => void;
  onCsrfRenewed: () => Promise<void>;
  onAuthenticationRequired: () => void;
};

/**
 * TOTP enrolment: sudo → `POST …/totp/setup` → QR (drawn in the browser) and
 * the manual secret → label + code → `POST …/totp/confirm`. A wrong code
 * keeps the setup handle for another attempt; an expired setup offers a
 * restart; the secret lives only in this component's state.
 */
export function TotpSetupWizard({
  csrfToken,
  ensureSudo,
  existingLabels,
  onDone,
  onCancel,
  onCsrfRenewed,
  onAuthenticationRequired,
}: TotpSetupWizardProps) {
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [stage, setStage] = useState<"starting" | "ready" | "expired" | "failed">("starting");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [code, setCode] = useState("");
  const started = useRef(false);
  const waitSeconds = useWaitSeconds(feedback);
  const busy = pending || waitSeconds > 0;

  const start = useCallback(async () => {
    setStage("starting");
    setSetup(null);
    setFeedback(null);
    setLabelError(null);
    setCode("");
    setPending(true);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({ method: "POST", path: "/api/account/security/totp/setup", csrfToken }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        const parsed = parseSetup(outcome.body);
        if (!parsed) {
          setStage("failed");
          setFeedback({ tone: "danger", detail: sharedCopy.unexpected });
          return;
        }
        setSetup(parsed);
        setStage("ready");
        return;
      }
      if (outcome.kind === "sudo_cancelled") {
        onCancel();
        return;
      }
      const next = feedbackFor(outcome, () => null, onAuthenticationRequired);
      setStage("failed");
      if (next === "reload-csrf") {
        setFeedback({ tone: "warning", detail: sharedCopy.csrfRenewed });
        await onCsrfRenewed();
        return;
      }
      setFeedback(next);
    } catch {
      setStage("failed");
      setFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      setPending(false);
    }
  }, [csrfToken, ensureSudo, onAuthenticationRequired, onCancel, onCsrfRenewed]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  const confirm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!setup || busy) return;
    const trimmedLabel = normalizeLabel(label);
    const digits = code.replace(/\s+/g, "");
    if (trimmedLabel.length === 0 || trimmedLabel.length > MAX_LABEL_LENGTH || !TOTP_CODE.test(digits)) return;
    if (existingLabels.includes(trimmedLabel)) {
      setLabelError(totpCopy.duplicate);
      return;
    }
    setPending(true);
    setFeedback(null);
    setLabelError(null);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({
          method: "POST",
          path: "/api/account/security/totp/confirm",
          csrfToken,
          body: { setupHandle: setup.setupHandle, code: digits, label: trimmedLabel },
        }),
        ensureSudo,
      );
      setCode("");
      if (outcome.kind === "ok") {
        setSetup(null);
        onDone(totpCopy.added);
        return;
      }
      const next = feedbackFor(outcome, (error, detail) => {
        if (error === "setup_expired") {
          setStage("expired");
          return { tone: "warning", detail: detail || totpCopy.expired };
        }
        if (error === "duplicate_label") {
          setLabelError(detail);
          return { tone: "danger", detail };
        }
        if (error === "invalid_code" || error === "invalid_request") return { tone: "danger", detail };
        return null;
      }, onAuthenticationRequired);
      if (next === "reload-csrf") {
        setFeedback({ tone: "warning", detail: sharedCopy.csrfRenewed });
        await onCsrfRenewed();
        return;
      }
      setFeedback(next);
    } catch {
      setFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      setPending(false);
    }
  };

  return (
    <TaskDialog description={totpCopy.effect} onDismiss={onCancel} pending={pending} title={totpCopy.title}>
      {stage === "starting" ? (
        <TaskBody>
          <div className="flex justify-center py-8 text-sm text-muted-foreground">
            <ActionProgress label={totpCopy.starting} />
          </div>
        </TaskBody>
      ) : stage === "failed" || stage === "expired" ? (
        <>
          <TaskBody>
            <FeedbackAlert feedback={feedback ?? { tone: "warning", detail: totpCopy.setupFailed }} waitSeconds={waitSeconds} />
          </TaskBody>
          <DialogFooter>
            <Button type="button" disabled={pending} onClick={onCancel} size="lg" variant="ghost">
              Vazgeç
            </Button>
            <Button type="button" disabled={busy} onClick={() => void start()} size="lg" variant="solid">
              {totpCopy.restart}
            </Button>
          </DialogFooter>
        </>
      ) : setup ? (
        <form className={taskFormClass} onSubmit={(event) => void confirm(event)}>
          <TaskBody>
            <div className="flex flex-col items-center gap-3 text-center text-sm">
              <p>{totpCopy.scan}</p>
              {/* Always on white: a scanner needs the code dark on light in both themes */}
              <div className="rounded-xl bg-white p-2">
                <QrCode value={setup.otpauthUri} label={totpCopy.qrLabel} />
              </div>
              <p className="text-xs text-muted-foreground">{totpCopy.manualLead}</p>
              <code
                className="rounded-lg bg-muted px-3 py-2 font-mono text-sm tracking-wider text-foreground wrap-anywhere select-all"
                translate="no"
                aria-label="Elle giriş anahtarı"
              >
                {groupSecret(setup.secret)}
              </code>
              <p className="text-xs text-muted-foreground">
                Son geçerlilik saati: {expiryFormatter.format(new Date(setup.expiresAt))}
              </p>
            </div>
            <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
            <Field label="Uygulama adı" hint={totpCopy.labelHint} error={fieldError(labelError)}>
              <Input
                name="label"
                type="text"
                autoComplete="off"
                required
                maxLength={MAX_LABEL_LENGTH}
                disabled={busy}
                value={label}
                onChange={(event) => {
                  setLabel(event.currentTarget.value);
                  setLabelError(null);
                }}
              />
            </Field>
            <Field label="Uygulamadaki kod" hint={totpCopy.codeHint(setup.policy.digits)}>
              <Input
                name="code"
                type="text"
                inputMode="numeric"
                pattern="[0-9 ]*"
                autoComplete="one-time-code"
                required
                maxLength={12}
                disabled={busy}
                value={code}
                onChange={(event) => setCode(event.currentTarget.value)}
              />
            </Field>
          </TaskBody>
          <DialogFooter>
            <Button type="button" disabled={pending} onClick={onCancel} size="lg" variant="ghost">
              Vazgeç
            </Button>
            <Button
              type="submit"
              disabled={busy || label.trim().length === 0 || !TOTP_CODE.test(code.replace(/\s+/g, ""))}
              size="lg"
              variant="solid"
            >
              {pending ? <ActionProgress label="Doğrulanıyor" /> : "Doğrula ve ekle"}
            </Button>
          </DialogFooter>
        </form>
      ) : null}
    </TaskDialog>
  );
}

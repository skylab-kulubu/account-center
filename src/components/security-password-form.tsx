"use client";

import { Button, Checkbox, DialogFooter, Field, Input } from "@skylab-kulubu/skylcn-ui";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { FeedbackAlert, feedbackFor, sharedCopy, useWaitSeconds } from "@/components/security-shared";
import type { Feedback } from "@/components/security-shared";
import { TaskBody, TaskDialog, taskFormClass } from "@/components/task-dialog";
import { ActionProgress } from "@/components/ui-states";
import { isObject, runWithSudo, securityRequest } from "@/lib/security-client";
import type { EnsureSudo } from "@/lib/security-client";

const MAX_PASSWORD_LENGTH = 1_024;

export const passwordCopy = {
  mismatch: "Parolalar eşleşmiyor.",
  policyLead: "Bu parola kurallara uymuyor:",
  hints: ["En az 8 karakter", "Kullanıcı adın ya da e-posta adresin olamaz"],
  changed: "Parola değiştirildi.",
  set: "Parola belirlendi.",
  othersLoggedOut: "Diğer cihazlardan çıkış yapıldı.",
} as const;

type PasswordFormProps = {
  csrfToken: string;
  hasPassword: boolean;
  ensureSudo: EnsureSudo;
  onDone: (message: string) => void;
  onCancel: () => void;
  onCsrfRenewed: () => Promise<void>;
  onAuthenticationRequired: () => void;
};

/**
 * In a dialog: new password + confirmation + "log out other sessions" (default on). The
 * form posts once, never keeps the password after the answer, and renders
 * the realm policy rejection from the server's own Turkish `detail`.
 */
export function PasswordForm({
  csrfToken,
  hasPassword,
  ensureSudo,
  onDone,
  onCancel,
  onCsrfRenewed,
  onAuthenticationRequired,
}: PasswordFormProps) {
  const baseId = useId();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [logoutOthers, setLogoutOthers] = useState(true);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [policyRejected, setPolicyRejected] = useState(false);
  const waitSeconds = useWaitSeconds(feedback);
  const busy = pending || waitSeconds > 0;
  const mismatch = confirmation.length > 0 && confirmation !== password;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) return;
    if (password !== confirmation) {
      setFeedback({ tone: "danger", detail: passwordCopy.mismatch });
      return;
    }
    setPending(true);
    setFeedback(null);
    setPolicyRejected(false);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({
          method: "POST",
          path: "/api/account/security/password",
          csrfToken,
          body: { newPassword: password, logoutOtherSessions: logoutOthers },
        }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        setPassword("");
        setConfirmation("");
        onDone([hasPassword ? passwordCopy.changed : passwordCopy.set, logoutOthers ? passwordCopy.othersLoggedOut : null]
          .filter(Boolean).join(" "));
        return;
      }
      const next = feedbackFor(outcome, (error, detail) => {
        if (error === "password_policy") {
          setPolicyRejected(true);
          return { tone: "danger", detail };
        }
        if (error === "password_rejected" || error === "invalid_request") return { tone: "danger", detail };
        return null;
      }, onAuthenticationRequired);
      if (next === "reload-csrf") {
        setFeedback({ tone: "warning", detail: sharedCopy.csrfRenewed });
        await onCsrfRenewed();
        return;
      }
      setFeedback(next);
      if (outcome.kind === "error" && isObject(outcome.body) && outcome.body.error === "password_policy") {
        setConfirmation("");
      }
    } catch {
      setFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      setPending(false);
    }
  };

  const titleId = `${baseId}-title`;
  return (
    <TaskDialog
      onDismiss={onCancel}
      pending={pending}
      title={hasPassword ? "Parolayı değiştir" : "Parola belirle"}
      titleId={titleId}
    >
      <form className={taskFormClass} aria-labelledby={titleId} onSubmit={(event) => void submit(event)}>
        <TaskBody>
          <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
          <Field
            invalid={policyRejected}
            label="Yeni parola"
            description={(
              <>
                {policyRejected ? <span className="block text-destructive">{passwordCopy.policyLead}</span> : null}
                {passwordCopy.hints.map((hint) => <span className="block" key={hint}>{hint}</span>)}
              </>
            )}
          >
            <Input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              autoFocus
              required
              maxLength={MAX_PASSWORD_LENGTH}
              disabled={busy}
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
          </Field>
          <Field label="Yeni parola (tekrar)" error={mismatch ? passwordCopy.mismatch : undefined}>
            <Input
              name="confirmation"
              type="password"
              autoComplete="new-password"
              required
              maxLength={MAX_PASSWORD_LENGTH}
              disabled={busy}
              value={confirmation}
              onChange={(event) => setConfirmation(event.currentTarget.value)}
            />
          </Field>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <Checkbox
              className="size-5"
              name="logoutOtherSessions"
              checked={logoutOthers}
              disabled={busy}
              onCheckedChange={(checked) => setLogoutOthers(checked)}
            />
            Diğer cihazlardan çıkış yap
          </label>
        </TaskBody>
        <DialogFooter>
          <Button type="button" disabled={pending} onClick={onCancel} size="lg" variant="ghost">
            Vazgeç
          </Button>
          <Button
            type="submit"
            disabled={busy || password.length === 0 || confirmation.length === 0 || mismatch}
            size="lg"
            variant="solid"
          >
            {pending ? <ActionProgress label="Kaydediliyor" /> : "Kaydet"}
          </Button>
        </DialogFooter>
      </form>
    </TaskDialog>
  );
}

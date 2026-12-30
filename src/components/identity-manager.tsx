"use client";

import { AtSign, GraduationCap, Mail, UserRound } from "lucide-react";
import { Button, DialogFooter, Field, Input } from "@skylab-kulubu/skylcn-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { SIGN_OUT_FORM_ID } from "@/components/account-menu";
import { FeedbackAlert, feedbackFor, fieldError, loginPath, PageNotice, sharedCopy, useWaitSeconds } from "@/components/security-shared";
import type { Feedback } from "@/components/security-shared";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { useSudo } from "@/components/sudo-provider";
import { TaskBody, TaskDialog, taskFormClass } from "@/components/task-dialog";
import { ActionProgress, LoadingList, RetryableError } from "@/components/ui-states";
import {
  checkPersonName,
  checkUsername,
  MAX_PERSON_NAME_LENGTH,
  personNameLabels,
  personNameMessage,
  USERNAME_MAX_LENGTH,
  usernameMessage,
} from "@/lib/identity-fields";
import type { PersonNameField } from "@/lib/identity-fields";
import { detailOf, errorOf, isObject, responseJson, runWithSudo, securityRequest } from "@/lib/security-client";
import type { EnsureSudo, MutationOutcome } from "@/lib/security-client";

const RETURN_TO = "/identity";

/** Browser-side copy of `IdentityPayload` (`src/server/identity/view.ts`). */
export type IdentityPayload = {
  firstName: string | null;
  lastName: string | null;
  nameLocked: boolean;
  username: string;
  usernameChangeAvailableAt: string | null;
  verifiedYtu: boolean;
  schoolEmail: string | null;
  email: string | null;
  emailVerified: boolean;
  csrfToken: string;
};

export const identityCopy = {
  loading: "Kimlik bilgileri yükleniyor",
  loadFailed: {
    title: "Kimlik bilgileri yüklenemedi",
    detail: "Biraz sonra yeniden dene.",
  },
  contract: {
    title: "Kimlik bilgileri yüklenemedi",
    detail: "Sayfayı yenile.",
  },
  name: {
    title: "Ad soyad",
    missing: "Tanımlı değil",
    locked: "Adın YTÜ hesabından gelir. Yanlışsa yönetim ekibine yaz.",
    formTitle: "Adı düzenle",
    hint: `En fazla ${MAX_PERSON_NAME_LENGTH} karakter; < > & " gibi işaretler kullanılamaz.`,
    save: "Kaydet",
    saving: "Kaydediliyor",
    saved: "Adın güncellendi.",
    coreDeferred: "Kulüp profilindeki adın daha sonra güncellenecek.",
    unchanged: "Değişiklik yok.",
    lockedNow: "Adın artık YTÜ hesabından geliyor; buradan değiştirilemez.",
  },
  username: {
    title: "Kullanıcı adı",
    formTitle: "Kullanıcı adını değiştir",
    label: "Yeni kullanıcı adı",
    hint: "3–30 karakter: küçük harf (a-z), rakam, nokta ve alt çizgi.",
    continue: "Devam et",
    same: "Bu zaten kullanıcı adın.",
    taken: "Bu kullanıcı adı kullanılıyor.",
    cooldown: (absolute: string, relative: string) =>
      `Kullanıcı adını en erken ${absolute} tarihinde değiştirebilirsin (${relative}).`,
    changing: "Değiştiriliyor",
    changed: (username: string) => `Kullanıcı adın artık ${username}.`,
    confirm: {
      title: "Kullanıcı adın değişsin mi?",
      lead: (username: string) => `Yeni kullanıcı adın: ${username}`,
      consequences: [
        "Eski adın boşa çıkar ve başkası alabilir.",
        "Kullanıcı adını 14 günde bir değiştirebilirsin.",
      ],
      confirm: "Değiştir",
    },
  },
  ytu: {
    title: "YTÜ hesabı",
    verified: "Bağlı",
    link: "YTÜ hesabını bağla",
    confirm: {
      title: "YTÜ hesabın bağlansın mı?",
      consequences: [
        "Adın ve okul e-postan YTÜ hesabından gelir; buradan değiştirilemez.",
        "Okul e-postan, giriş yaptığın YTÜ hesabındaki adres olur.",
        "Bağlantı kalıcıdır; kaldırılamaz.",
      ],
      confirm: "Devam et",
      redirecting: "Microsoft’a yönlendiriliyorsun",
    },
    unexpectedAnswer: "Yönlendirilemedi. Yeniden dene.",
    signOut: "Çıkış yap",
    notices: {
      linked: {
        tone: "positive",
        title: "YTÜ hesabın bağlandı",
        detail: "Adın ve okul e-postan artık YTÜ hesabından gelir.",
        // Only shown when the freshly read identity confirms the link.
        assertsLink: true,
      },
      cancelled: {
        tone: "neutral",
        title: "YTÜ hesabı bağlanmadı",
        detail: "Değişiklik yapılmadı.",
      },
      error: {
        tone: "warning",
        title: "YTÜ hesabı bağlanamadı",
        detail: "Bu YTÜ hesabı başka bir SKY LAB hesabına bağlı olabilir. Yeniden dene; sorun sürerse yönetim ekibine yaz.",
      },
      school_in_use: {
        tone: "warning",
        title: "YTÜ hesabı bağlanmadı",
        detail: "Bu okul adresiyle başka bir hesabın var. Onunla giriş yap.",
        assertsLink: false,
        signOut: true,
      },
      unverified: {
        tone: "warning",
        title: "Bağlantı doğrulanamadı",
        detail: "YTÜ hesabın bağlı görünmüyor. Yeniden dene.",
      },
    },
    alreadyLinkedNotice: {
      tone: "neutral",
      title: "YTÜ hesabın zaten bağlı",
      detail: "",
      assertsLink: true,
    },
  },
  email: {
    title: "E-posta",
    unverified: "Doğrulanmadı",
    missing: "Tanımlı değil",
  },
} as const;

type Flow =
  | { kind: "name" }
  | { kind: "username"; stage: "form" | "confirm" }
  | { kind: "ytu-link" };

type Notice = {
  tone: "positive" | "neutral" | "warning";
  title: string;
  detail: string;
  /**
   * States that the YTÜ account is linked (`true`) or could not be (`false`).
   * Such a notice is rendered only while the freshly read identity agrees,
   * because `?ytu=` travels in the address bar: a crafted link must not make
   * the page assert a fact the identity contradicts.
   */
  assertsLink?: boolean;
  /** The next step is another account: offers the shell's own sign-out. */
  signOut?: true;
};

/** `?ytu=` values the identity page announces after the Microsoft round trip (`src/server/identity/ytu-link.ts`). */
export type YtuLinkOutcome = keyof typeof identityCopy.ytu.notices;

export const YTU_LINK_QUERY = "ytu";

export function ytuLinkNotice(value: string | null): Notice | null {
  if (!value || !Object.hasOwn(identityCopy.ytu.notices, value)) return null;
  return identityCopy.ytu.notices[value as YtuLinkOutcome];
}

/**
 * The Keycloak authorization URL the BFF answered, accepted only as an
 * absolute HTTPS address on the Keycloak origin this deployment was built
 * with. The origin comes from the server-rendered page, not from the answer,
 * so a rewritten or injected answer cannot send the browser elsewhere.
 */
export function authorizationUrlOf(answer: unknown, expectedOrigin: string): string | null {
  if (!isObject(answer) || typeof answer.authorizationUrl !== "string" || answer.authorizationUrl.length > 4_096) return null;
  try {
    const url = new URL(answer.authorizationUrl);
    return url.protocol === "https:" && url.origin === expectedOrigin ? url.href : null;
  } catch {
    return null;
  }
}

const absoluteFormatter = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

/** Turkish relative and absolute wording of the next allowed username change, or `null` once it has passed. */
export function describeCooldown(availableAt: Date, now: Date = new Date()): { relative: string; absolute: string } | null {
  const remaining = availableAt.getTime() - now.getTime();
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  const minutes = Math.ceil(remaining / 60_000);
  const hours = Math.ceil(remaining / 3_600_000);
  const days = Math.ceil(remaining / 86_400_000);
  const relative = minutes < 60 ? `${minutes} dakika sonra` : hours < 24 ? `${hours} saat sonra` : `${days} gün sonra`;
  return { relative, absolute: absoluteFormatter.format(availableAt) };
}

function optionalText(value: unknown, maximum = 320): value is string | null {
  return value === null || (typeof value === "string" && value.length <= maximum);
}

function validIsoDate(value: unknown) {
  return typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
}

/** Fail-closed parser for the BFF identity payload: nothing unexpected reaches the DOM. */
export function parseIdentityPayload(value: unknown): IdentityPayload | null {
  if (
    !isObject(value) ||
    !optionalText(value.firstName, 255) ||
    !optionalText(value.lastName, 255) ||
    typeof value.nameLocked !== "boolean" ||
    typeof value.username !== "string" ||
    value.username.length === 0 ||
    value.username.length > 255 ||
    (value.usernameChangeAvailableAt !== null && !validIsoDate(value.usernameChangeAvailableAt)) ||
    typeof value.verifiedYtu !== "boolean" ||
    !optionalText(value.schoolEmail) ||
    !optionalText(value.email) ||
    typeof value.emailVerified !== "boolean" ||
    typeof value.csrfToken !== "string" ||
    value.csrfToken.length < 1 ||
    value.csrfToken.length > 128
  ) return null;
  return {
    firstName: value.firstName,
    lastName: value.lastName,
    nameLocked: value.nameLocked,
    username: value.username,
    usernameChangeAvailableAt: value.usernameChangeAvailableAt as string | null,
    verifiedYtu: value.verifiedYtu,
    schoolEmail: value.schoolEmail,
    email: value.email,
    emailVerified: value.emailVerified,
    csrfToken: value.csrfToken,
  };
}

function fullName(payload: Pick<IdentityPayload, "firstName" | "lastName">) {
  return [payload.firstName, payload.lastName].filter(Boolean).join(" ") || null;
}

type NameFormProps = {
  payload: IdentityPayload;
  onDone: (message: string, coreSync: "synced" | "failed" | "disabled") => void;
  onCancel: () => void;
  onLocked: (detail: string) => void;
  onCsrfRenewed: () => Promise<void>;
  onAuthenticationRequired: () => void;
};

/**
 * First and last name, checked with the shared rules before the request,
 * patched without Sudo mode. The SPI's `invalid_name` names the field; a
 * `403 name_locked` means the account became a Verified YTÜ account since
 * the page loaded, so the page re-reads the identity instead of retrying.
 */
function NameForm({ payload, onDone, onCancel, onLocked, onCsrfRenewed, onAuthenticationRequired }: NameFormProps) {
  const baseId = useId();
  const [values, setValues] = useState<Record<PersonNameField, string>>({
    firstName: payload.firstName ?? "",
    lastName: payload.lastName ?? "",
  });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PersonNameField, string>>>({});
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const waitSeconds = useWaitSeconds(feedback);
  const inputs = useRef<Partial<Record<PersonNameField, HTMLInputElement | null>>>({});
  /** The field to focus once the DOM shows its error and the inputs are enabled again. */
  const focusField = useRef<PersonNameField | null>(null);
  const busy = pending || waitSeconds > 0;
  const fields: PersonNameField[] = ["firstName", "lastName"];

  useEffect(() => {
    const field = focusField.current;
    if (!field || pending) return;
    focusField.current = null;
    inputs.current[field]?.focus();
  }, [fieldErrors, pending]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const checked: Partial<Record<PersonNameField, string>> = {};
    const errors: Partial<Record<PersonNameField, string>> = {};
    for (const field of fields) {
      const check = checkPersonName(values[field]);
      if (check.ok) checked[field] = check.value;
      else errors[field] = personNameMessage(field, check.reason);
    }
    if (errors.firstName || errors.lastName) {
      focusField.current = fields.find((field) => errors[field]) ?? null;
      setFieldErrors(errors);
      return;
    }
    const body = { firstName: checked.firstName!, lastName: checked.lastName! };
    if (body.firstName === (payload.firstName ?? "") && body.lastName === (payload.lastName ?? "")) {
      setFeedback({ tone: "warning", detail: identityCopy.name.unchanged });
      return;
    }
    setPending(true);
    setFeedback(null);
    setFieldErrors({});
    try {
      const response = await securityRequest({ method: "PATCH", path: "/api/account/identity/name", csrfToken: payload.csrfToken, body });
      const answer = await responseJson(response);
      if (response.ok) {
        const coreSync = isObject(answer) && (answer.coreSync === "failed" || answer.coreSync === "disabled") ? answer.coreSync : "synced";
        onDone(identityCopy.name.saved, coreSync);
        return;
      }
      const error = errorOf(answer);
      if (response.status === 403 && error === "name_locked") {
        onLocked(detailOf(answer, identityCopy.name.lockedNow));
        return;
      }
      if (response.status === 400 && error === "invalid_name" && isObject(answer) &&
        (answer.field === "firstName" || answer.field === "lastName")) {
        const field = answer.field;
        focusField.current = field;
        setFieldErrors({ [field]: detailOf(answer, personNameMessage(field, "empty")) });
        return;
      }
      const outcome: MutationOutcome = { kind: "error", response, status: response.status, body: answer };
      const next = feedbackFor(outcome, (code, detail) => {
        if (code === "invalid_name") return { tone: "danger", detail };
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

  const titleId = `${baseId}-title`;
  return (
    <TaskDialog
      description={identityCopy.name.hint}
      onDismiss={onCancel}
      pending={pending}
      title={identityCopy.name.formTitle}
      titleId={titleId}
    >
      <form className={taskFormClass} aria-labelledby={titleId} noValidate onSubmit={(event) => void submit(event)}>
        <TaskBody>
          <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
          {fields.map((field, index) => {
            const error = fieldErrors[field];
            return (
              <Field error={fieldError(error)} key={field} label={personNameLabels[field]}>
                <Input
                  ref={(element) => { inputs.current[field] = element; }}
                  name={field}
                  type="text"
                  autoComplete={field === "firstName" ? "given-name" : "family-name"}
                  autoFocus={index === 0}
                  required
                  maxLength={MAX_PERSON_NAME_LENGTH}
                  disabled={busy}
                  value={values[field]}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setValues((previous) => ({ ...previous, [field]: next }));
                    if (error) setFieldErrors((previous) => ({ ...previous, [field]: undefined }));
                  }}
                />
              </Field>
            );
          })}
        </TaskBody>
        <DialogFooter>
          <Button type="button" disabled={pending} onClick={onCancel} size="lg" variant="ghost">
            Vazgeç
          </Button>
          <Button
            type="submit"
            disabled={busy || values.firstName.trim().length === 0 || values.lastName.trim().length === 0}
            size="lg"
            variant="solid"
          >
            {pending ? <ActionProgress label={identityCopy.name.saving} /> : identityCopy.name.save}
          </Button>
        </DialogFooter>
      </form>
    </TaskDialog>
  );
}

type UsernameFormProps = {
  payload: IdentityPayload;
  stage: "form" | "confirm";
  onConfirmationChange: (open: boolean) => void;
  ensureSudo: (options?: { challenged?: boolean }) => Promise<boolean>;
  onDone: (username: string) => void;
  onCancel: () => void;
  onCsrfRenewed: () => Promise<void>;
  onAuthenticationRequired: () => void;
};

/**
 * New username → local pattern check → confirmation dialog stating the
 * consequences → the request behind Sudo mode (`runWithSudo` opens the
 * dialog on `428` and retries once). `username_taken` and `invalid_username`
 * land on the field; `username_cooldown` shows the next allowed moment.
 */
function UsernameForm({
  payload,
  stage,
  onConfirmationChange,
  ensureSudo,
  onDone,
  onCancel,
  onCsrfRenewed,
  onAuthenticationRequired,
}: UsernameFormProps) {
  const baseId = useId();
  const [value, setValue] = useState("");
  const [candidate, setCandidate] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const waitSeconds = useWaitSeconds(feedback);
  const input = useRef<HTMLInputElement>(null);
  /** Set when the field must regain focus once its error is shown and the input is enabled again. */
  const focusInput = useRef(false);
  const busy = pending || waitSeconds > 0;

  useEffect(() => {
    if (!focusInput.current || pending) return;
    focusInput.current = false;
    input.current?.focus();
  }, [problem, pending]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const check = checkUsername(value);
    if (!check.ok) {
      focusInput.current = true;
      setProblem(usernameMessage(check.reason));
      return;
    }
    if (check.value === payload.username.toLowerCase()) {
      focusInput.current = true;
      setProblem(identityCopy.username.same);
      return;
    }
    setProblem(null);
    setFeedback(null);
    setCandidate(check.value);
    onConfirmationChange(true);
  };

  const change = async () => {
    if (!candidate || pending) return;
    onConfirmationChange(false);
    setPending(true);
    setFeedback(null);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({
          method: "POST",
          path: "/api/account/identity/username",
          csrfToken: payload.csrfToken,
          body: { username: candidate },
        }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        setValue("");
        onDone(candidate);
        return;
      }
      if (outcome.kind === "error" && isObject(outcome.body)) {
        const code = errorOf(outcome.body);
        if (code === "username_taken" || code === "invalid_username") {
          focusInput.current = true;
          setProblem(detailOf(outcome.body, code === "username_taken" ? identityCopy.username.taken : usernameMessage("invalid_characters")));
          return;
        }
        if (code === "username_cooldown") {
          const availableAt = typeof outcome.body.availableAt === "string" ? new Date(outcome.body.availableAt) : null;
          const cooldown = availableAt ? describeCooldown(availableAt) : null;
          setFeedback({
            tone: "danger",
            detail: cooldown
              ? `${detailOf(outcome.body, "")} ${identityCopy.username.cooldown(cooldown.absolute, cooldown.relative)}`.trim()
              : detailOf(outcome.body, sharedCopy.unexpected),
          });
          return;
        }
      }
      const next = feedbackFor(outcome, () => null, onAuthenticationRequired);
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
      setCandidate(null);
    }
  };

  const dismissConfirmation = () => {
    setCandidate(null);
    onConfirmationChange(false);
  };

  const titleId = `${baseId}-title`;
  const asking = stage === "confirm" && candidate !== null;
  return (
    <>
      <TaskDialog
        // The question below is a dialog beside this one, so an Escape pressed outside both reaches
        // both; it is the question's. Inside this one it would lose its own dimming of the page.
        onDismiss={() => { if (!asking) onCancel(); }}
        pending={pending}
        title={identityCopy.username.formTitle}
        titleId={titleId}
      >
        <form className={taskFormClass} aria-labelledby={titleId} noValidate onSubmit={submit}>
          <TaskBody>
            <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
            <Field error={fieldError(problem)} description={identityCopy.username.hint} label={identityCopy.username.label}>
              <Input
                ref={input}
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                required
                maxLength={USERNAME_MAX_LENGTH}
                disabled={busy}
                value={value}
                onChange={(event) => {
                  setValue(event.currentTarget.value.toLowerCase());
                  if (problem) setProblem(null);
                }}
              />
            </Field>
          </TaskBody>
          <DialogFooter>
            <Button type="button" disabled={pending} onClick={onCancel} size="lg" variant="ghost">
              Vazgeç
            </Button>
            <Button type="submit" disabled={busy || value.trim().length === 0} size="lg" variant="solid">
              {pending ? <ActionProgress label={identityCopy.username.changing} /> : identityCopy.username.continue}
            </Button>
          </DialogFooter>
        </form>
      </TaskDialog>
      {asking ? (
        <TaskDialog
          description={identityCopy.username.confirm.lead(candidate)}
          finalFocus={input}
          onDismiss={dismissConfirmation}
          title={identityCopy.username.confirm.title}
        >
          <TaskBody><Consequences items={identityCopy.username.confirm.consequences} /></TaskBody>
          <DialogFooter>
            <Button type="button" onClick={dismissConfirmation} size="lg" variant="ghost">
              Vazgeç
            </Button>
            <Button type="button" onClick={() => void change()} size="lg" variant="solid">
              {identityCopy.username.confirm.confirm}
            </Button>
          </DialogFooter>
        </TaskDialog>
      ) : null}
    </>
  );
}

/** What a change that cannot be undone brings, in the dialog that asks for it. */
function Consequences({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  );
}

type YtuLinkDialogProps = {
  payload: IdentityPayload;
  keycloakOrigin: string;
  ensureSudo: EnsureSudo;
  onDismiss: () => void;
  onAlreadyLinked: () => void;
  onCsrfRenewed: () => Promise<void>;
  onAuthenticationRequired: () => void;
};

/**
 * "YTÜ hesabımı bağla": the consequences (the name and school e-mail become
 * YTÜ's and lock, the school e-mail is the Microsoft account's address, no
 * unlink) and one button. Because the link cannot be undone, confirming runs
 * the same Sudo mode step as the username change (`runWithSudo` opens the
 * dialog on `428` and retries once); the BFF then starts the `idp_link`
 * action and the browser navigates to the Keycloak address it answered,
 * which must be on this deployment's Keycloak origin. The person comes back
 * to this page with `?ytu=`. The dialog stays busy while the browser leaves,
 * and a `409 already_linked` re-reads the identity instead.
 */
function YtuLinkDialog({
  payload,
  keycloakOrigin,
  ensureSudo,
  onDismiss,
  onAlreadyLinked,
  onCsrfRenewed,
  onAuthenticationRequired,
}: YtuLinkDialogProps) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const waitSeconds = useWaitSeconds(feedback);
  const busy = pending || waitSeconds > 0;

  const start = async () => {
    if (busy) return;
    setPending(true);
    setFeedback(null);
    let leaving = false;
    try {
      const outcome = await runWithSudo(
        () => securityRequest({ method: "POST", path: "/api/account/identity/ytu-link", csrfToken: payload.csrfToken }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        const authorizationUrl = authorizationUrlOf(outcome.body, keycloakOrigin);
        if (!authorizationUrl) {
          setFeedback({ tone: "warning", detail: identityCopy.ytu.unexpectedAnswer });
          return;
        }
        leaving = true;
        window.location.assign(authorizationUrl);
        return;
      }
      if (outcome.kind === "error" && outcome.status === 409 && errorOf(outcome.body) === "already_linked") {
        onAlreadyLinked();
        return;
      }
      const next = feedbackFor(outcome, () => null, onAuthenticationRequired);
      if (next === "reload-csrf") {
        setFeedback({ tone: "warning", detail: sharedCopy.csrfRenewed });
        await onCsrfRenewed();
        return;
      }
      setFeedback(next);
    } catch {
      setFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      if (!leaving) setPending(false);
    }
  };

  return (
    <TaskDialog
      onDismiss={onDismiss}
      pending={pending}
      title={identityCopy.ytu.confirm.title}
    >
      <TaskBody>
        <Consequences items={identityCopy.ytu.confirm.consequences} />
        <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
      </TaskBody>
      <DialogFooter>
        <Button type="button" disabled={pending} onClick={onDismiss} size="lg" variant="ghost">
          Vazgeç
        </Button>
        <Button type="button" disabled={busy} onClick={() => void start()} size="lg" variant="solid">
          {pending ? <ActionProgress label={identityCopy.ytu.confirm.redirecting} /> : identityCopy.ytu.confirm.confirm}
        </Button>
      </DialogFooter>
    </TaskDialog>
  );
}

/**
 * The identity page: name (locked for a Verified YTÜ account), username
 * (confirmation + Sudo mode, 14-day cooldown), YTÜ status with the link
 * (a confirmation dialog, Sudo mode, then Keycloak's `idp_link` action at
 * Microsoft, announced from `?ytu=` on return) and the e-mail rows, all read
 * from `/api/account/identity` and always re-read after a change; the
 * server's identity, not the answer of a mutation or a value in the address,
 * is what the page shows. `keycloakOrigin` is server-rendered from
 * `OIDC_ISSUER` and is the only origin the link may navigate to.
 */
export function IdentityManager({ keycloakOrigin }: { keycloakOrigin: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { ensureSudo, invalidateSudo } = useSudo();
  const [payload, setPayload] = useState<IdentityPayload | null>(null);
  const [problem, setProblem] = useState<{ title: string; detail: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [flow, setFlow] = useState<Flow | null>(null);
  // The Microsoft round trip ends in a full navigation, so its outcome is read once at mount.
  const [returnNotice] = useState<Notice | null>(() => ytuLinkNotice(searchParams.get(YTU_LINK_QUERY)));
  const [notices, setNotices] = useState<Notice[]>(() => returnNotice ? [returnNotice] : []);
  const firstLoadStarted = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const focusNotice = useRef(returnNotice !== null);
  const returnHandled = useRef(false);

  useEffect(() => {
    if (!returnNotice || returnHandled.current) return;
    returnHandled.current = true;
    const remaining = new URLSearchParams(searchParams.toString());
    remaining.delete(YTU_LINK_QUERY);
    const query = remaining.toString();
    window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
  }, [pathname, returnNotice, searchParams]);

  const onAuthenticationRequired = useCallback(() => {
    router.replace(loginPath(RETURN_TO));
  }, [router]);

  const load = useCallback(async (preserve = false) => {
    if (!preserve) setLoading(true);
    setProblem(null);
    try {
      const response = await fetch("/api/account/identity", { cache: "no-store", credentials: "same-origin" });
      const body = await responseJson(response);
      if (response.status === 401) {
        onAuthenticationRequired();
        return;
      }
      if (!response.ok) {
        setProblem({ title: identityCopy.loadFailed.title, detail: detailOf(body, identityCopy.loadFailed.detail) });
        return;
      }
      const parsed = parseIdentityPayload(body);
      if (!parsed) {
        setProblem(identityCopy.contract);
        return;
      }
      setPayload(parsed);
    } catch {
      setProblem(identityCopy.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [onAuthenticationRequired]);

  useEffect(() => {
    if (firstLoadStarted.current) return;
    firstLoadStarted.current = true;
    void load();
  }, [load]);

  // The notices region exists only once the identity is shown; a notice seeded from `?ytu=` waits for it.
  useEffect(() => {
    if (!focusNotice.current || !noticeRef.current) return;
    focusNotice.current = false;
    noticeRef.current.focus();
  }, [notices, payload]);

  const openFlow = useCallback((next: Flow, element: HTMLElement) => {
    trigger.current = element;
    setNotices([]);
    setFlow(next);
  }, []);

  const closeFlow = useCallback(() => {
    setFlow(null);
    const element = trigger.current;
    trigger.current = null;
    queueMicrotask(() => {
      if (element?.isConnected) element.focus();
    });
  }, []);

  const finishFlow = useCallback(async (next: Notice[]) => {
    setFlow(null);
    trigger.current = null;
    focusNotice.current = true;
    setNotices(next);
    await load(true);
  }, [load]);

  const csrfRenewed = useCallback(async () => {
    invalidateSudo();
    await load(true);
  }, [invalidateSudo, load]);

  if (loading && !payload) return <LoadingList label={identityCopy.loading} />;

  if (problem || !payload) {
    return (
      <RetryableError
        detail={problem?.detail ?? identityCopy.loadFailed.detail}
        onRetry={() => void load()}
        pending={loading}
        title={problem?.title ?? identityCopy.loadFailed.title}
      />
    );
  }

  // A notice that states whether the account is linked is shown only while the server's identity agrees.
  const visibleNotices = notices.filter(({ assertsLink }) => assertsLink === undefined || assertsLink === payload.verifiedYtu);
  const cooldown = payload.usernameChangeAvailableAt ? describeCooldown(new Date(payload.usernameChangeAvailableAt)) : null;

  return (
    <>
      {visibleNotices.length > 0 ? (
        <div ref={noticeRef} className="flex flex-col gap-3" role="status" tabIndex={-1}>
          {visibleNotices.map((notice) => (
            <PageNotice
              key={`${notice.title}|${notice.detail}`}
              role={null}
              tone={notice.tone}
              title={notice.title}
              detail={notice.detail}
              // SkyApp owns the session of its embedded pages, so there only the sentence is shown.
              action={notice.signOut ? (
                <Button className="in-data-[embedded=skyapp]:hidden" form={SIGN_OUT_FORM_ID} size="sm" type="submit" variant="link">
                  {identityCopy.ytu.signOut}
                </Button>
              ) : undefined}
            />
          ))}
        </div>
      ) : null}

      <SettingsGroup footer={payload.nameLocked ? identityCopy.name.locked : undefined}>
        <SettingsRow
          detail={fullName(payload) ?? identityCopy.name.missing}
          icon={<UserRound aria-hidden="true" />}
          onPress={payload.nameLocked ? undefined : (event) => openFlow({ kind: "name" }, event.currentTarget)}
          title={identityCopy.name.title}
        />
        <SettingsRow
          detail={(
            <>
              {payload.username}
              {cooldown ? <>{" "}<span className="mt-1 block">{identityCopy.username.cooldown(cooldown.absolute, cooldown.relative)}</span></> : null}
            </>
          )}
          icon={<AtSign aria-hidden="true" />}
          onPress={cooldown ? undefined : (event) => openFlow({ kind: "username", stage: "form" }, event.currentTarget)}
          title={identityCopy.username.title}
        />
      </SettingsGroup>

      <SettingsGroup>
        {payload.verifiedYtu ? (
          <SettingsRow
            detail={[identityCopy.ytu.verified, payload.schoolEmail].filter(Boolean).join(" · ")}
            icon={<GraduationCap aria-hidden="true" />}
            title={identityCopy.ytu.title}
          />
        ) : (
          <SettingsRow
            icon={<GraduationCap aria-hidden="true" />}
            onPress={(event) => openFlow({ kind: "ytu-link" }, event.currentTarget)}
            title={identityCopy.ytu.link}
            tone="action"
          />
        )}
        <SettingsRow
          detail={(
            <>
              {payload.email ?? identityCopy.email.missing}
              {payload.email && !payload.emailVerified
                ? <> · <span className="text-warning">{identityCopy.email.unverified}</span></>
                : null}
            </>
          )}
          href="/email"
          icon={<Mail aria-hidden="true" />}
          title={identityCopy.email.title}
        />
      </SettingsGroup>

      {flow?.kind === "name" && !payload.nameLocked ? (
        <NameForm
          payload={payload}
          onDone={(message, coreSync) => void finishFlow([
            { tone: "positive", title: message, detail: "" },
            ...(coreSync === "failed"
              ? [{ tone: "warning" as const, title: identityCopy.name.coreDeferred, detail: "" }]
              : []),
          ])}
          onCancel={closeFlow}
          onLocked={(detail) => void finishFlow([{ tone: "warning", title: "Ad değiştirilemedi", detail }])}
          onCsrfRenewed={csrfRenewed}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}
      {flow?.kind === "username" ? (
        <UsernameForm
          payload={payload}
          stage={flow.stage}
          onConfirmationChange={(open) => setFlow({ kind: "username", stage: open ? "confirm" : "form" })}
          ensureSudo={ensureSudo}
          onDone={(username) => void finishFlow([
            { tone: "positive", title: identityCopy.username.changed(username), detail: "" },
          ])}
          onCancel={closeFlow}
          onCsrfRenewed={csrfRenewed}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}
      {flow?.kind === "ytu-link" && !payload.verifiedYtu ? (
        <YtuLinkDialog
          payload={payload}
          keycloakOrigin={keycloakOrigin}
          ensureSudo={ensureSudo}
          onDismiss={closeFlow}
          onAlreadyLinked={() => void finishFlow([identityCopy.ytu.alreadyLinkedNotice])}
          onCsrfRenewed={csrfRenewed}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}
    </>
  );
}

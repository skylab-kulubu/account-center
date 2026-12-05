"use client";

import { AtSign, GraduationCap, Link2, Mail, MailCheck, MailX, Pencil, Plus, RotateCcw, Star, Trash2 } from "lucide-react";
import { Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { framedStateCard } from "@/components/framed-state";
import { parsePrimaryEmailNudge, PrimaryEmailNudgeCard } from "@/components/primary-email-nudge";
import { FeedbackAlert, feedbackFor, loginPath, sharedCopy, useWaitSeconds } from "@/components/security-shared";
import type { Feedback } from "@/components/security-shared";
import { SettingsGroup, StatusBadge } from "@/components/settings";
import { useSudo } from "@/components/sudo-provider";
import { ActionProgress, RetryableError } from "@/components/ui-states";
import { emailDeliveryCopy, parseUndeliverable, undeliverableRows } from "@/lib/email-delivery";
import type { UndeliverableEmailKind } from "@/lib/email-delivery";
import {
  checkEmailAddress,
  checkEmailCode,
  clubDomainAddressMessage,
  EMAIL_CODE_LIFETIME_SECONDS,
  emailAddressMessage,
  isEmailCodeAttempts,
  isClubDomainAddress,
  isEmailCodeSeconds,
  isSchoolDomainAddress,
  MAX_EMAIL_ADDRESS_LENGTH,
  normalizeEmailAddress,
  schoolDomainAddressMessage,
} from "@/lib/email-fields";
import type { PendingEmailChange, PrimaryEmailChoice } from "@/lib/email-fields";
import { primaryEmailNudgeFor } from "@/lib/primary-email-nudge";
import type { PrimaryEmailNudge } from "@/lib/primary-email-nudge";
import { detailOf, errorOf, isObject, responseJson, runWithSudo, securityRequest } from "@/lib/security-client";
import type { EnsureSudo, MutationOutcome } from "@/lib/security-client";

const RETURN_TO = "/email";
/** Where "YTÜ hesabını bağla" already lives: the identity page's YTÜ section. */
const YTU_LINK_PAGE = "/identity";

/** Browser-side copy of `EmailPayload` (`src/server/email/view.ts`). */
export type EmailPayload = {
  email: string | null;
  emailVerified: boolean;
  primary: PrimaryEmailChoice | "none";
  schoolEmail: string | null;
  verifiedYtu: boolean;
  personalEmail: string | null;
  personalEmailVerified: boolean;
  /** The read-only Club e-mail; `null` for none (also for an older BFF without the member). */
  clubEmail: string | null;
  csrfToken: string;
  /** K4c: the nudge the BFF says to show, `null` for none (also for an older BFF without the member). */
  primaryEmailNudge: PrimaryEmailNudge | null;
  /** Which addresses SkyNotify no longer mails; `[]` for none (also for an older BFF without the member). */
  undeliverable: UndeliverableEmailKind[];
};

export const emailCopy = {
  loading: "E-posta adreslerin yükleniyor",
  loadFailed: {
    title: "E-posta adreslerin yüklenemedi",
    detail: "Kimlik hizmetine şu anda ulaşılamıyor. Kısa bir süre sonra yeniden deneyebilirsin.",
  },
  contract: {
    title: "E-posta adresleri: beklenmeyen yanıt",
    detail: "Sayfayı yenileyip yeniden dene.",
  },
  verified: "Doğrulandı",
  unverified: "Doğrulanmadı",
  linkYtu: "YTÜ hesabını bağla",
  school: {
    title: "Okul e-postası",
    missing: "Kayıtlı değil",
    verifiedDetail: "YTÜ Microsoft hesabınla doğrulandı. \"YTÜ ile giriş\" her zaman çalışır.",
    unverifiedDetail: "YTÜ hesabın bağlı olmadığı için doğrulanmadı ve birincil adres yapılamaz.",
    missingDetail: "YTÜ hesabını bağladığında okul e-postan buraya gelir.",
    verifiedMissingDetail: "YTÜ hesabın bağlı ama okul e-postan henüz gelmedi; bir sonraki YTÜ girişinde gelir.",
  },
  personal: {
    title: "Kişisel e-posta",
    empty: "Henüz kişisel e-posta eklemedin.",
    emptyDetail: "Bir kişisel adres eklersen SKY LAB postalarını oraya yönlendirebilirsin.",
    verifiedDetail: "Kodla doğrulandı.",
    unverifiedDetail: "Doğrulanmadı; birincil adres yapılamaz.",
    add: "Kişisel e-posta ekle",
    change: "Değiştir",
    remove: "Kaldır",
    removeBlocked: "Bu adres birincil adresin ve yerine geçebilecek, YTÜ hesabınla doğrulanmış bir okul e-postan yok; kaldırırsan giriş yapabileceğin bir adres kalmaz. YTÜ hesabını bağlayabilir ya da adresi değiştirebilirsin.",
    waiting: "Bekleyen bir kod var — gir",
    addAnother: "Başka bir adres ekle",
  },
  club: {
    title: "Kulüp e-postası",
    detail: "Giriş için kullanılabilir; değiştirilemez.",
  },
  /**
   * A1c: the primary is an address set before v2 that is neither the school
   * nor a personal address. Proving it with the code makes it the personal
   * e-mail; it stays the primary.
   */
  legacy: {
    badge: "Kişisel e-posta olarak doğrulanmamış",
    detail: "Birincil adresin; kişisel e-posta olarak henüz doğrulanmadı. Bu adrese gelen 6 haneli kodu girersen kişisel e-postan olur ve birincil adresin olarak kalır.",
    prove: "Kodla doğrula",
    title: "Birincil adresini doğrula",
    hint: (address: string) =>
      `${address} adresine 6 haneli bir doğrulama kodu göndereceğiz; kod 10 dakika geçerli. Kodu girdiğinde bu adres kişisel e-postan olur ve birincil adresin olarak kalır. Göndermeden önce kimliğini doğrulaman istenir.`,
  },
  add: {
    title: "Kişisel e-posta ekle",
    label: "E-posta adresi",
    hint: "Bu adrese 6 haneli bir doğrulama kodu göndereceğiz; kod 10 dakika geçerli. Göndermeden önce kimliğini doğrulaman istenir.",
    send: "Kod gönder",
    sending: "Gönderiliyor",
    invalid: emailAddressMessage,
    alreadyYours: "Bu adres zaten hesabında kayıtlı.",
    taken: "Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.",
    schoolDomain: schoolDomainAddressMessage,
    clubDomain: clubDomainAddressMessage,
  },
  change: {
    title: "Kişisel e-postayı değiştir",
    label: "Yeni e-posta adresi",
    hint: (current: string) =>
      `Yeni adrese 6 haneli bir doğrulama kodu göndereceğiz; kod 10 dakika geçerli. Kodu girene kadar ${current} kişisel adresin olarak kalır. Göndermeden önce kimliğini doğrulaman istenir.`,
    primary: "Birincil adresin de yeni adrese geçer.",
  },
  code: {
    title: "Doğrulama kodunu gir",
    sentTo: (address: string) => `${address} adresine 6 haneli bir kod gönderdik. Kodu kimseyle paylaşma.`,
    replaces: (current: string) => `Kodu girdiğinde ${current} yerine bu adres kişisel e-postan olur.`,
    keepsPrimary: "Kodu girdiğinde bu adres kişisel e-postan olur; birincil adresin olarak kalır.",
    attemptsLeft: (attemptsLeft: number) => `${attemptsLeft} deneme hakkın kaldı.`,
    label: "Doğrulama kodu",
    hint: "Postadaki 6 rakamı gir; araya giren boşluklar sorun değil.",
    remaining: "Kalan süre:",
    confirm: "Doğrula",
    confirming: "Doğrulanıyor",
    resend: "Yeni kod gönder",
    resent: "Yeni bir kod gönderdik. Önceki kod artık geçersiz.",
    wrong: (attemptsLeft: number) => `Kod yanlış. ${attemptsLeft} deneme hakkın kaldı.`,
    wrongUnknown: "Kod yanlış. Postadaki kodu yeniden kontrol et.",
    exhausted: "Kodu çok kez yanlış girdin; bu kod artık geçersiz. Yeni kod iste.",
    gone: "Bu kodun süresi dolmuş ya da kod artık geçerli değil. Yeni kod iste.",
    expired: "Kodun süresi doldu. Yeni kod iste.",
    confirmed: (address: string) => `${address} doğrulandı.`,
    replaced: (address: string, previous: string) =>
      `${address} doğrulandı; kişisel e-postan artık bu adres. ${previous} ile artık giriş yapamazsın.`,
    proven: (address: string) => `${address} doğrulandı; artık kişisel e-postan ve birincil adresin olarak kalıyor.`,
  },
  primary: {
    title: "Birincil e-posta",
    none: (email: string | null) => email
      ? `Şu anki birincil adresin ${email}; okul ya da kişisel adreslerinden biri değil. Aşağıdan birini seçebilirsin.`
      : "Birincil adresin yok. Aşağıdan birini seçebilirsin.",
    legacy: (email: string, canChoose: boolean) =>
      `Şu anki birincil adresin ${email}; kişisel e-posta olarak henüz doğrulanmadı. Yukarıdan kodla doğrularsan birincil adresin olarak kalır.${canChoose ? " Ya da aşağıdan okul e-postanı seçebilirsin." : ""}`,
    noAddress: "Birincil adres seçmek için önce bir kişisel e-posta ekle ya da YTÜ hesabını bağla.",
    schoolUnverified: "YTÜ hesabın bağlanmadan birincil adres yapılamaz.",
    personalUnverified: "Doğrulanmadığı için birincil adres yapılamaz; adresi yeniden yazıp gelen kodla doğrula.",
    personalClub: "Kulüp adresleri birincil e-posta olamaz.",
    save: "Birincil adresi kaydet",
    saving: "Kaydediliyor",
    saved: (address: string) => `Birincil adresin güncellendi. SKY LAB postaları artık ${address} adresine gider.`,
    sudo: "Kaydetmeden önce kimliğini doğrulaman istenir.",
  },
  remove: {
    title: "Kişisel e-posta kaldırılsın mı?",
    body: (address: string) => `${address} hesabından kaldırılacak. Bu adresle artık giriş yapamazsın.`,
    primary: "Bu adres birincil adresin; kaldırınca SKY LAB postaları okul e-postana gider.",
    sudo: "Onayladıktan sonra kimliğini doğrulaman istenir.",
    confirm: "Kaldır",
    removing: "Kaldırılıyor",
    removed: "Kişisel e-postan kaldırıldı.",
  },
} as const;

type Notice = { tone: "positive" | "warning"; title: string; detail: string };

type Flow =
  /**
   * Adding a first personal address, replacing the existing one (`change`),
   * or proving the legacy primary as the personal address (`prove`, A1c);
   * `waiting` restores the code panel.
   */
  | { kind: "add" | "change" | "prove"; waiting?: PendingEmailChange }
  | { kind: "remove" };

function optionalAddress(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0 && value.length <= 320);
}

/** Fail-closed parser for the BFF payload: nothing unexpected reaches the DOM. */
export function parseEmailPayload(value: unknown): EmailPayload | null {
  if (
    !isObject(value) ||
    !optionalAddress(value.email) ||
    typeof value.emailVerified !== "boolean" ||
    (value.primary !== "school" && value.primary !== "personal" && value.primary !== "none") ||
    !optionalAddress(value.schoolEmail) ||
    typeof value.verifiedYtu !== "boolean" ||
    !optionalAddress(value.personalEmail) ||
    typeof value.personalEmailVerified !== "boolean" ||
    (value.clubEmail !== undefined && !optionalAddress(value.clubEmail)) ||
    typeof value.csrfToken !== "string" ||
    value.csrfToken.length < 1 ||
    value.csrfToken.length > 128
  ) return null;
  return {
    email: value.email,
    emailVerified: value.emailVerified,
    primary: value.primary,
    schoolEmail: value.schoolEmail,
    verifiedYtu: value.verifiedYtu,
    personalEmail: value.personalEmail,
    personalEmailVerified: value.personalEmailVerified,
    clubEmail: value.clubEmail ?? null,
    csrfToken: value.csrfToken,
    primaryEmailNudge: parsePrimaryEmailNudge(value.primaryEmailNudge),
    undeliverable: parseUndeliverable(value.undeliverable),
  };
}

/** The warning line under an address; the row names it with `aria-describedby`, the text carries the meaning, not the colour. */
function DeliveryWarning({ id }: { id: string }) {
  return (
    <small id={id} className="email-delivery-warning">
      <MailX aria-hidden="true" size={13} />
      {emailDeliveryCopy.address}
    </small>
  );
}

/** The row's grouping: labelled by its address and described by the warning when there is one. */
function rowGroup(addressId: string, warningId: string, warned: boolean) {
  return warned ? { role: "group", "aria-labelledby": addressId, "aria-describedby": warningId } as const : {};
}

/**
 * The BFF's nudge, shown only while the addresses on the page agree with it:
 * a nudge that names a flow the page cannot run is never shown.
 */
function shownNudge(payload: EmailPayload) {
  const nudge = payload.primaryEmailNudge;
  return nudge !== null && primaryEmailNudgeFor(payload, new Set()) === nudge && legacyPrimaryOf(payload) === null ? nudge : null;
}

/** Whether a nudge's flow can run with these addresses (an intent from the home page is checked again here). */
function nudgeApplies(payload: EmailPayload, nudge: PrimaryEmailNudge) {
  return primaryEmailNudgeFor(payload, new Set()) === nudge && legacyPrimaryOf(payload) === null;
}

/**
 * `{ pending }` of `GET /api/account/email/pending`: the waiting change,
 * `null` when nothing waits, `undefined` for an answer outside the contract
 * (treated like nothing waiting: the page simply does not restore).
 */
export function parsePendingPayload(value: unknown): PendingEmailChange | null | undefined {
  if (!isObject(value)) return undefined;
  if (value.pending === null) return null;
  const pending = value.pending;
  if (
    !isObject(pending) ||
    !optionalAddress(pending.address) ||
    pending.address === null ||
    typeof pending.expiresAt !== "string" ||
    pending.expiresAt.length > 64 ||
    !isEmailCodeAttempts(pending.attemptsLeft) ||
    !isEmailCodeSeconds(pending.secondsLeft)
  ) return undefined;
  return {
    address: pending.address,
    expiresAt: pending.expiresAt,
    attemptsLeft: pending.attemptsLeft,
    secondsLeft: pending.secondsLeft,
  };
}

/**
 * The addresses the account already owns, so asking for their code would be
 * a no-op: the school address and a proven personal address, as the SPI
 * counts them. A personal address that was never proven is not owned yet:
 * its code is how the person proves it. The primary is one of these, except
 * a legacy primary, which is exactly what a person proves to make it the
 * personal address.
 */
function knownAddresses(payload: EmailPayload) {
  return [payload.schoolEmail, payload.personalEmailVerified ? payload.personalEmail : null]
    .filter((address): address is string => address !== null)
    .map(normalizeEmailAddress);
}

/** Whether two addresses are the same as the SPI compares them. */
function sameAddress(a: string, b: string) {
  return normalizeEmailAddress(a) === normalizeEmailAddress(b);
}

/**
 * A1c: the Primary e-mail when it is neither the school nor a personal
 * address (set before v2) and the person has no personal address yet;
 * otherwise `null`. Its code makes it the personal address, and it stays
 * the primary (the SPI keeps a proven current primary primary).
 */
export function legacyPrimaryOf(payload: Pick<EmailPayload, "email" | "primary" | "personalEmail">) {
  return payload.primary === "none" && payload.email !== null && payload.personalEmail === null ? payload.email : null;
}

/** Why the address can never be the personal e-mail (a YTÜ or a club address), or `null`; the SPI stays the judge. */
function domainRefusalOf(address: string) {
  if (isSchoolDomainAddress(address)) return emailCopy.add.schoolDomain;
  if (isClubDomainAddress(address)) return emailCopy.add.clubDomain;
  return null;
}

/**
 * Seconds left until `closesAt`, a `performance.now()` instant, ticking once a
 * second while any are left. The monotonic clock means neither a wrong nor a
 * changed browser clock moves the moment the code input closes; the start
 * comes from the server's `secondsLeft`. `restart(at)` moves the clock to the
 * instant a new deadline was computed from (in the event handler that sets
 * it), so the first second shown is exactly the server's count.
 */
function useCountdown(closesAt: number | null) {
  const [now, setNow] = useState(() => performance.now());
  const remaining = closesAt === null ? 0 : Math.max(0, Math.ceil((closesAt - now) / 1_000));
  const running = closesAt !== null && remaining > 0;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(performance.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [running, closesAt]);
  const restart = useCallback((at: number) => setNow(at), []);
  return { remaining, restart };
}

/** When a code the server gave `secondsLeft` for closes, counted from `from` on the monotonic clock. */
function closesAfter(secondsLeft: number, from = performance.now()) {
  return from + secondsLeft * 1_000;
}

function formatCountdown(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function YtuLink() {
  return (
    <Link className="security-action email-link-action" href={YTU_LINK_PAGE}>
      <Link2 aria-hidden="true" size={15} />
      {emailCopy.linkYtu}
    </Link>
  );
}

type FlowCallbacks = {
  ensureSudo: EnsureSudo;
  onCsrfRenewed: () => Promise<void>;
  onAuthenticationRequired: () => void;
};

type CodeState =
  /** The code can be typed. */
  | "open"
  /** The last wrong code used the final attempt (`attemptsLeft: 0`). */
  | "exhausted"
  /** The SPI has nothing pending any more (expired, used, replaced). */
  | "gone";

/** The code panel's subject: the address, the SPI's deadline (its identity) and when the input closes here. */
type OpenCode = { address: string; expiresAt: string; closesAt: number };

/**
 * "Kişisel e-posta ekle" / "Değiştir": the address → Sudo mode
 * (`runWithSudo` opens the dialog on `428` and retries once) →
 * `change-request` → the code panel with the address, the ten-minute
 * countdown, the six-digit input and "yeni kod gönder". The code is
 * confirmed with the session only. A wrong code shows the tries left; an
 * exhausted, vanished or timed-out code closes the input until a new code is
 * sent. `waiting` opens straight on the code panel of a change the SPI still
 * holds (read from `GET /api/account/email/pending`); nothing about the
 * change is ever stored in the browser. `replacing` is the personal address
 * a confirmed code replaces (the primary moves with it when it was primary).
 */
function PersonalEmailFlow({
  payload,
  replacing,
  proving,
  waiting,
  onDone,
  onCancel,
  ensureSudo,
  onCsrfRenewed,
  onAuthenticationRequired,
}: FlowCallbacks & {
  payload: EmailPayload;
  replacing: string | null;
  /** The legacy primary this flow proves (A1c): no address to type, the code goes to it. */
  proving: string | null;
  waiting?: PendingEmailChange;
  onDone: (address: string) => void;
  /**
   * Closes the flow. `openCode` is the deadline (`expiresAt`) of a code the
   * person could still have entered, `null` when the code panel showed a dead
   * code, and absent when no code panel was shown.
   */
  onCancel: (openCode?: string | null) => void;
}) {
  const baseId = useId();
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** Which action a lockout or rate limit applies to, so a wait on one never blocks the other. */
  const [waitScope, setWaitScope] = useState<"send" | "confirm">("send");
  const waitSeconds = useWaitSeconds(feedback);
  const [change, setChange] = useState<OpenCode | null>(() =>
    waiting ? { address: waiting.address, expiresAt: waiting.expiresAt, closesAt: closesAfter(waiting.secondsLeft) } : null);
  /** Addresses the SPI said belong to someone else; they are never mailed again from this form. */
  const [taken, setTaken] = useState<Record<string, string>>({});
  /** Tries left on the current code, when the SPI said so (a restored change or a wrong code). */
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(waiting?.attemptsLeft ?? null);
  const [code, setCode] = useState("");
  const [codeState, setCodeState] = useState<CodeState>("open");
  const [resent, setResent] = useState(false);
  const { remaining, restart } = useCountdown(change?.closesAt ?? null);
  const addressInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const focusTarget = useRef<"address" | "code" | null>(null);

  useEffect(() => {
    if (pending || !focusTarget.current) return;
    const target = focusTarget.current;
    focusTarget.current = null;
    (target === "address" ? addressInput : codeInput).current?.focus();
  }, [pending, fieldError, change, codeState]);

  const expired = change !== null && remaining === 0;
  const sendBlocked = pending || (waitScope === "send" && waitSeconds > 0);
  const codeClosed = expired || codeState !== "open";
  const confirmBlocked = pending || codeClosed || (waitScope === "confirm" && waitSeconds > 0);

  const handleFailure = async (
    outcome: Exclude<MutationOutcome, { kind: "ok" }>,
    scope: "send" | "confirm",
    handled: (error: string, detail: string) => Feedback | null,
  ) => {
    const next = feedbackFor(outcome, handled, onAuthenticationRequired);
    if (next === "reload-csrf") {
      setFeedback({ tone: "warning", detail: sharedCopy.csrfRenewed });
      await onCsrfRenewed();
      return;
    }
    setWaitScope(scope);
    setFeedback(next);
  };

  /** Asks the SPI to mail a code; the second call for the same address is "yeni kod gönder". */
  const send = async (address: string, again: boolean) => {
    setPending(true);
    setFeedback(null);
    setFieldError(null);
    setResent(false);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({
          method: "POST",
          path: "/api/account/email/change-request",
          csrfToken: payload.csrfToken,
          body: { address },
        }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        const body = isObject(outcome.body) ? outcome.body : {};
        const expiresAt = typeof body.expiresAt === "string" ? body.expiresAt : "";
        // An answer without the server's count falls back to the code's whole life; the SPI stays the judge.
        const secondsLeft = isEmailCodeSeconds(body.secondsLeft) ? body.secondsLeft : EMAIL_CODE_LIFETIME_SECONDS;
        const at = performance.now();
        restart(at);
        setChange({ address, expiresAt, closesAt: closesAfter(secondsLeft, at) });
        setCode("");
        setCodeState("open");
        setAttemptsLeft(null);
        setResent(again);
        focusTarget.current = "code";
        return;
      }
      if (!again && outcome.kind === "error") {
        const error = errorOf(outcome.body);
        const fallback = error === "email_taken"
          ? emailCopy.add.taken
          : error === "email_school_domain" ? emailCopy.add.schoolDomain
          : error === "email_club_domain" ? emailCopy.add.clubDomain : emailCopy.add.invalid;
        const refused = error === "invalid_address" || error === "email_taken" ||
          error === "email_school_domain" || error === "email_club_domain";
        if (proving && refused) {
          // No address field to point at: the refusal is the panel's own message.
          setFeedback({ tone: "danger", detail: detailOf(outcome.body, fallback) });
          return;
        }
        if (refused) {
          const detail = detailOf(outcome.body, fallback);
          if (error === "email_taken") setTaken((previous) => ({ ...previous, [address]: detail }));
          focusTarget.current = "address";
          setFieldError(detail);
          return;
        }
      }
      await handleFailure(outcome, "send", (error, detail) => {
        if (error === "email_not_sent") return { tone: "warning", detail };
        return null;
      });
    } catch {
      setFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      setPending(false);
    }
  };

  const submitAddress = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sendBlocked) return;
    const check = checkEmailAddress(value);
    if (!check.ok) {
      focusTarget.current = "address";
      setFieldError(emailCopy.add.invalid);
      return;
    }
    const address = check.value;
    if (Object.hasOwn(taken, address)) {
      focusTarget.current = "address";
      setFieldError(taken[address]!);
      return;
    }
    if (knownAddresses(payload).includes(address)) {
      focusTarget.current = "address";
      setFieldError(emailCopy.add.alreadyYours);
      return;
    }
    const domainRefusal = domainRefusalOf(address);
    if (domainRefusal) {
      focusTarget.current = "address";
      setFieldError(domainRefusal);
      return;
    }
    void send(address, false);
  };

  const submitCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!change || confirmBlocked) return;
    const checked = checkEmailCode(code);
    if (!checked.ok) return;
    const digits = checked.value;
    setPending(true);
    setFeedback(null);
    setFieldError(null);
    setResent(false);
    try {
      const response = await securityRequest({
        method: "POST",
        path: "/api/account/email/confirm",
        csrfToken: payload.csrfToken,
        body: { code: digits },
      });
      const body = response.status === 204 ? null : await responseJson(response);
      if (response.ok) {
        onDone(change.address);
        return;
      }
      setCode("");
      const error = errorOf(body);
      if (response.status === 400 && error === "invalid_code") {
        const left = isObject(body) && typeof body.attemptsLeft === "number" ? body.attemptsLeft : null;
        setAttemptsLeft(left);
        if (left === 0) {
          setCodeState("exhausted");
          return;
        }
        focusTarget.current = "code";
        setFieldError(left === null ? emailCopy.code.wrongUnknown : emailCopy.code.wrong(left));
        return;
      }
      if (response.status === 404 && error === "no_pending_change") {
        setCodeState("gone");
        return;
      }
      if (response.status === 400 && (error === "email_school_domain" || error === "email_club_domain")) {
        // A code requested before the rule: the SPI dropped the change, and the address is refused locally from now on.
        const detail = detailOf(body, error === "email_club_domain" ? emailCopy.add.clubDomain : emailCopy.add.schoolDomain);
        setChange(null);
        setCodeState("open");
        setAttemptsLeft(null);
        if (proving) {
          setFeedback({ tone: "danger", detail });
          return;
        }
        setValue(change.address);
        focusTarget.current = "address";
        setFieldError(detail);
        return;
      }
      if (response.status === 409 && error === "email_taken") {
        // The code is burned and the address belongs to someone else now: back to the address, never mailed again.
        const detail = detailOf(body, emailCopy.add.taken);
        setTaken((previous) => ({ ...previous, [change.address]: detail }));
        setValue(change.address);
        setChange(null);
        setCodeState("open");
        setAttemptsLeft(null);
        focusTarget.current = "address";
        setFieldError(detail);
        return;
      }
      await handleFailure({ kind: "error", response, status: response.status, body }, "confirm", () => null);
    } catch {
      setFeedback({ tone: "warning", detail: sharedCopy.network });
    } finally {
      setPending(false);
    }
  };

  if (!change && proving) {
    const hintId = `${baseId}-prove-hint`;
    return (
      <form
        className="security-panel"
        aria-labelledby={`${baseId}-title`}
        aria-describedby={hintId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!sendBlocked) void send(proving, false);
        }}
      >
        <h3 id={`${baseId}-title`} className="security-panel__title">
          <MailCheck aria-hidden="true" size={16} />
          {emailCopy.legacy.title}
        </h3>
        <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
        <p id={hintId} className="email-code__lead">{emailCopy.legacy.hint(proving)}</p>
        <div className="security-panel__actions">
          <Button type="button" disabled={pending} onClick={() => onCancel()} size="lg" variant="outline">
            Vazgeç
          </Button>
          <Button type="submit" autoFocus disabled={sendBlocked} size="lg" variant="solid">
            {pending ? <ActionProgress label={emailCopy.add.sending} /> : emailCopy.add.send}
          </Button>
        </div>
      </form>
    );
  }

  if (!change) {
    const inputId = `${baseId}-address`;
    const hintId = `${inputId}-hint`;
    const errorId = `${inputId}-error`;
    return (
      <form className="security-panel" aria-labelledby={`${baseId}-title`} noValidate onSubmit={submitAddress}>
        <h3 id={`${baseId}-title`} className="security-panel__title">
          {replacing ? <Pencil aria-hidden="true" size={16} /> : <Plus aria-hidden="true" size={16} />}
          {replacing ? emailCopy.change.title : emailCopy.add.title}
        </h3>
        <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
        <div className="sudo-field">
          <label htmlFor={inputId}>{replacing ? emailCopy.change.label : emailCopy.add.label}</label>
          <input
            ref={addressInput}
            id={inputId}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            required
            maxLength={MAX_EMAIL_ADDRESS_LENGTH}
            disabled={sendBlocked}
            aria-describedby={fieldError ? `${errorId} ${hintId}` : hintId}
            aria-invalid={fieldError ? true : undefined}
            value={value}
            onChange={(event) => {
              setValue(event.currentTarget.value);
              if (fieldError) setFieldError(null);
            }}
          />
          {fieldError ? <small id={errorId} className="security-field-error" role="alert">{fieldError}</small> : null}
          <small id={hintId}>
            {replacing
              ? `${emailCopy.change.hint(replacing)}${payload.primary === "personal" ? ` ${emailCopy.change.primary}` : ""}`
              : emailCopy.add.hint}
          </small>
        </div>
        <div className="security-panel__actions">
          <Button type="button" disabled={pending} onClick={() => onCancel()} size="lg" variant="outline">
            Vazgeç
          </Button>
          <Button type="submit" disabled={sendBlocked || value.trim().length === 0} size="lg" variant="solid">
            {pending ? <ActionProgress label={emailCopy.add.sending} /> : emailCopy.add.send}
          </Button>
        </div>
      </form>
    );
  }

  const codeId = `${baseId}-code`;
  const codeHintId = `${codeId}-hint`;
  const codeErrorId = `${codeId}-error`;
  const closedMessage = codeState === "exhausted"
    ? emailCopy.code.exhausted
    : codeState === "gone"
      ? emailCopy.code.gone
      : expired
        ? emailCopy.code.expired
        : null;
  return (
    <form
      className="security-panel"
      aria-labelledby={`${baseId}-code-title`}
      aria-busy={pending}
      noValidate
      onSubmit={(event) => void submitCode(event)}
    >
      <h3 id={`${baseId}-code-title`} className="security-panel__title">
        <MailCheck aria-hidden="true" size={16} />
        {emailCopy.code.title}
      </h3>
      <p className="email-code__lead">{emailCopy.code.sentTo(change.address)}</p>
      {replacing && !sameAddress(replacing, change.address) ? (
        <p className="email-code__lead">{emailCopy.code.replaces(replacing)}</p>
      ) : null}
      {proving ? <p className="email-code__lead">{emailCopy.code.keepsPrimary}</p> : null}
      {!codeClosed ? (
        <p className="email-code__timer" role="timer">
          {emailCopy.code.remaining} <strong>{formatCountdown(remaining)}</strong>
        </p>
      ) : null}
      {resent ? <p className="email-code__resent" role="status">{emailCopy.code.resent}</p> : null}
      {attemptsLeft !== null && attemptsLeft > 0 && !codeClosed && !fieldError ? (
        <p className="email-code__timer">{emailCopy.code.attemptsLeft(attemptsLeft)}</p>
      ) : null}
      {closedMessage ? <FeedbackAlert feedback={{ tone: "warning", detail: closedMessage }} /> : null}
      <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
      <div className="sudo-field">
        <label htmlFor={codeId}>{emailCopy.code.label}</label>
        <input
          ref={codeInput}
          id={codeId}
          name="code"
          type="text"
          inputMode="numeric"
          pattern="[0-9 ]*"
          autoComplete="one-time-code"
          autoFocus
          required
          maxLength={11}
          disabled={codeClosed}
          readOnly={pending}
          aria-describedby={fieldError ? `${codeErrorId} ${codeHintId}` : codeHintId}
          aria-invalid={fieldError ? true : undefined}
          value={code}
          onChange={(event) => {
            setCode(event.currentTarget.value);
            if (fieldError) setFieldError(null);
          }}
        />
        {fieldError ? <small id={codeErrorId} className="security-field-error" role="alert">{fieldError}</small> : null}
        <small id={codeHintId}>{emailCopy.code.hint}</small>
      </div>
      <div className="security-panel__actions">
        <Button
          type="button"
          disabled={pending}
          onClick={() => onCancel(codeClosed ? null : change.expiresAt)}
          size="lg"
          variant="outline"
        >
          Vazgeç
        </Button>
        <Button type="button" disabled={sendBlocked} onClick={() => void send(change.address, true)} size="lg" variant="outline">
          <RotateCcw aria-hidden="true" size={15} />
          {emailCopy.code.resend}
        </Button>
        <Button
          type="submit"
          disabled={confirmBlocked || !checkEmailCode(code).ok}
          size="lg"
          variant="solid"
        >
          {pending ? <ActionProgress label={emailCopy.code.confirming} /> : emailCopy.code.confirm}
        </Button>
      </div>
    </form>
  );
}

type PrimaryOption = {
  which: PrimaryEmailChoice;
  title: string;
  address: string;
  /** Why the option cannot be chosen, or `null`. The current primary is never disabled. */
  blocked: string | null;
  action?: ReactNode;
};

function primaryOptions(payload: EmailPayload): PrimaryOption[] {
  const options: PrimaryOption[] = [];
  if (payload.schoolEmail) {
    const blocked = !payload.verifiedYtu && payload.primary !== "school";
    options.push({
      which: "school",
      title: emailCopy.school.title,
      address: payload.schoolEmail,
      blocked: blocked ? emailCopy.primary.schoolUnverified : null,
      ...(blocked ? { action: <YtuLink /> } : {}),
    });
  }
  if (payload.personalEmail) {
    // A club address kept from before the rule is never made primary (the SPI's `email_club_domain`); the current primary stays choosable.
    const current = payload.primary === "personal";
    const blocked = current ? null
      : isClubDomainAddress(payload.personalEmail) ? emailCopy.primary.personalClub
      : !payload.personalEmailVerified ? emailCopy.primary.personalUnverified : null;
    options.push({
      which: "personal",
      title: emailCopy.personal.title,
      address: payload.personalEmail,
      blocked,
    });
  }
  return options;
}

/**
 * The Primary e-mail: one radio per address that exists, the unproven ones
 * disabled with the reason (a school address needs the YTÜ link, which
 * lives on the identity page). Saving runs Sudo mode and `email/primary`;
 * a `409 email_not_verified` is explained with the same way out.
 */
function PrimarySelector({
  payload,
  busy,
  preselect,
  onDone,
  ensureSudo,
  onCsrfRenewed,
  onAuthenticationRequired,
}: FlowCallbacks & {
  payload: EmailPayload;
  busy: boolean;
  /**
   * K4c: the choice the nudge asked for, selected (when it can be chosen) with
   * the focus on the save button; saving still runs Sudo mode as always.
   */
  preselect?: PrimaryEmailChoice;
  onDone: (address: string) => void;
}) {
  const baseId = useId();
  const current = payload.primary === "none" ? null : payload.primary;
  const options = primaryOptions(payload);
  const preselected = preselect !== undefined && preselect !== current &&
    options.some((option) => option.which === preselect && option.blocked === null)
    ? preselect
    : null;
  const [selected, setSelected] = useState<PrimaryEmailChoice | null>(preselected ?? current);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [refusedSchool, setRefusedSchool] = useState(false);
  const waitSeconds = useWaitSeconds(feedback);
  const saveButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (preselected === null || !saveButton.current) return;
    saveButton.current.scrollIntoView?.({ block: "center" });
    saveButton.current.focus();
  }, [preselected]);

  const chosen = options.find((option) => option.which === selected) ?? null;

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!chosen || selected === current || pending || waitSeconds > 0) return;
    setPending(true);
    setFeedback(null);
    setRefusedSchool(false);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({
          method: "POST",
          path: "/api/account/email/primary",
          csrfToken: payload.csrfToken,
          body: { which: chosen.which },
        }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        onDone(chosen.address);
        return;
      }
      const next = feedbackFor(outcome, (error, detail) => {
        if (error === "email_not_verified") {
          setRefusedSchool(chosen.which === "school");
          return { tone: "danger", detail };
        }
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

  const legacyPrimary = legacyPrimaryOf(payload);
  // A YTÜ or club address cannot be proven ("Kodla doğrula" is disabled), so the page never points to that proof.
  const legacy = legacyPrimary !== null && domainRefusalOf(legacyPrimary) === null ? legacyPrimary : null;

  if (options.length === 0) {
    return (
      <div className="settings-row security-empty">
        <span className="settings-row__icon"><Star aria-hidden="true" size={19} /></span>
        <span className="settings-row__copy">
          <strong>{payload.email ?? emailCopy.school.missing}</strong>
          <small>{legacy ? emailCopy.primary.legacy(legacy, false) : emailCopy.primary.noAddress}</small>
        </span>
      </div>
    );
  }

  return (
    <form className="email-primary" onSubmit={(event) => void save(event)} aria-busy={pending}>
      <fieldset className="email-primary__options" disabled={pending}>
        <legend className="sr-only">{emailCopy.primary.title}</legend>
        {current === null ? (
          <p className="email-primary__none">
            {legacy ? emailCopy.primary.legacy(legacy, true) : emailCopy.primary.none(payload.email)}
          </p>
        ) : null}
        {options.map((option) => {
          const descriptionId = `${baseId}-${option.which}-blocked`;
          return (
            <div className="email-primary__option" key={option.which}>
              <label className="security-checkbox">
                <input
                  type="radio"
                  name="primary"
                  value={option.which}
                  checked={selected === option.which}
                  disabled={option.blocked !== null}
                  aria-describedby={option.blocked ? descriptionId : undefined}
                  onChange={() => {
                    setSelected(option.which);
                    setFeedback(null);
                    setRefusedSchool(false);
                  }}
                />
                <span>
                  <strong>{option.title}</strong>
                  <small>{option.address}</small>
                </span>
              </label>
              {option.blocked ? (
                <div className="email-primary__blocked">
                  <small id={descriptionId}>{option.blocked}</small>
                  {option.action}
                </div>
              ) : null}
            </div>
          );
        })}
      </fieldset>
      <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
      {refusedSchool ? <div className="email-primary__blocked"><YtuLink /></div> : null}
      <div className="security-panel__actions">
        <small className="email-primary__sudo">{emailCopy.primary.sudo}</small>
        <Button
          ref={saveButton}
          type="submit"
          disabled={busy || pending || waitSeconds > 0 || !chosen || selected === current}
          size="lg"
          variant="solid"
        >
          {pending ? <ActionProgress label={emailCopy.primary.saving} /> : emailCopy.primary.save}
        </Button>
      </div>
    </form>
  );
}

/** The removal confirmation: the consequences, then Sudo mode and `DELETE email/personal`. */
function RemoveDialog({
  payload,
  onDone,
  onCancel,
  ensureSudo,
  onCsrfRenewed,
  onAuthenticationRequired,
}: FlowCallbacks & {
  payload: EmailPayload & { personalEmail: string };
  onDone: () => void;
  onCancel: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** The SPI kept a primary personal address because no linked school address can take over. */
  const [noFallback, setNoFallback] = useState(false);
  const waitSeconds = useWaitSeconds(feedback);

  const remove = async () => {
    if (pending || waitSeconds > 0) return;
    setPending(true);
    setFeedback(null);
    setNoFallback(false);
    try {
      const outcome = await runWithSudo(
        () => securityRequest({ method: "DELETE", path: "/api/account/email/personal", csrfToken: payload.csrfToken }),
        ensureSudo,
      );
      if (outcome.kind === "ok") {
        onDone();
        return;
      }
      const next = feedbackFor(outcome, (error) => {
        if (error === "no_fallback_email") setNoFallback(true);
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
    <Dialog open disablePointerDismissal onOpenChange={(open) => { if (!open && !pending) onCancel(); }}>
      <DialogContent className="security-dialog" aria-busy={pending} hideClose={pending} finalFocus={false}>
        <DialogHeader>
          <DialogTitle>{emailCopy.remove.title}</DialogTitle>
          <DialogDescription>{emailCopy.remove.body(payload.personalEmail)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="account-dialog__body">
          {payload.primary === "personal" ? (
            <ul className="security-hints identity-consequences">
              <li>{emailCopy.remove.primary}</li>
            </ul>
          ) : null}
          <p className="identity-consequences__sudo">{emailCopy.remove.sudo}</p>
          <FeedbackAlert feedback={feedback} waitSeconds={waitSeconds} />
          {noFallback && !payload.verifiedYtu ? <div className="email-primary__blocked"><YtuLink /></div> : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" disabled={pending} onClick={onCancel} variant="outline">
            Vazgeç
          </Button>
          <Button
            type="button"
            disabled={pending || waitSeconds > 0}
            onClick={() => void remove()}
            variant="destructive"
          >
            {pending ? <ActionProgress label={emailCopy.remove.removing} /> : (
              <><Trash2 aria-hidden="true" size={16} />{emailCopy.remove.confirm}</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The e-mail page ("E-posta ve giriş"): the School e-mail (read-only, a
 * verified badge only for a Verified YTÜ account), the Personal e-mail
 * (add or change with a mailed six-digit code typed into this page, remove)
 * and the Primary e-mail choice, all read from `/api/account/email` and
 * re-read after every change; the server's addresses, not the answer of a
 * mutation, are what the page shows. A change still waiting for its code
 * (`/api/account/email/pending`) reopens the code panel on load and when the
 * person comes back to the page (from the mail app), never over a form they
 * are using.
 */
export function EmailManager({ intent = null }: {
  /**
   * K4c: the nudge the person followed from the home page
   * (`/email?intent=…`). Applied once after the first read, when the addresses
   * still allow it and no waiting code was restored; then dropped from the
   * address bar so a reload does not repeat it.
   */
  intent?: PrimaryEmailNudge | null;
} = {}) {
  const router = useRouter();
  const { ensureSudo, invalidateSudo } = useSudo();
  const [payload, setPayload] = useState<EmailPayload | null>(null);
  const [problem, setProblem] = useState<{ title: string; detail: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const firstLoadStarted = useRef(false);
  /** Read by the visibility listener, which must not replace a flow the person opened meanwhile. */
  const flowRef = useRef<Flow | null>(null);
  const payloadRef = useRef<EmailPayload | null>(null);
  /**
   * The waiting change (by its `expiresAt`) whose code panel the person closed
   * with "Vazgeç": returning to the tab does not force it open again in this
   * page instance; "Bekleyen bir kod var — gir" offers it instead.
   */
  const [dismissed, setDismissed] = useState<string | null>(null);
  const dismissedRef = useRef<string | null>(null);
  const removeBlockedId = useId();
  const legacyRefusalId = useId();
  const rowIds = useId();
  const trigger = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const focusNotice = useRef(false);
  /** Bumped by the K4c nudge: rebuilds the primary choice with the personal address preselected. */
  const [primaryRequest, setPrimaryRequest] = useState(0);
  const intentRef = useRef(intent);

  const onAuthenticationRequired = useCallback(() => {
    router.replace(loginPath(RETURN_TO));
  }, [router]);

  const load = useCallback(async (preserve = false): Promise<EmailPayload | null> => {
    if (!preserve) setLoading(true);
    setProblem(null);
    try {
      const response = await fetch("/api/account/email", { cache: "no-store", credentials: "same-origin" });
      const body = await responseJson(response);
      if (response.status === 401) {
        onAuthenticationRequired();
        return null;
      }
      if (!response.ok) {
        setProblem({ title: emailCopy.loadFailed.title, detail: detailOf(body, emailCopy.loadFailed.detail) });
        return null;
      }
      const parsed = parseEmailPayload(body);
      if (!parsed) {
        setProblem(emailCopy.contract);
        return null;
      }
      payloadRef.current = parsed;
      setPayload(parsed);
      return parsed;
    } catch {
      setProblem(emailCopy.loadFailed);
      return null;
    } finally {
      setLoading(false);
    }
  }, [onAuthenticationRequired]);

  const changeFlow = useCallback((next: Flow | null) => {
    flowRef.current = next;
    setFlow(next);
  }, []);

  const dismiss = useCallback((expiresAt: string | null) => {
    dismissedRef.current = expiresAt;
    setDismissed(expiresAt);
  }, []);

  /**
   * Reopens the code panel of a change the SPI still holds. `automatic` (on
   * load and on returning to the tab) skips the change the person closed with
   * "Vazgeç"; the offer button asks explicitly. Best effort: an answer that is
   * not a waiting change (an outage, drift) leaves the page as it is, nothing
   * waiting drops the offer, and a flow the person opened meanwhile is never
   * replaced.
   */
  const restoreWaiting = useCallback(async (current: EmailPayload, automatic: boolean) => {
    if (flowRef.current !== null) return;
    try {
      const response = await fetch("/api/account/email/pending", { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) return;
      const waiting = parsePendingPayload(await responseJson(response));
      if (waiting === undefined || flowRef.current !== null) return;
      if (waiting === null || waiting.secondsLeft === 0) {
        dismiss(null);
        return;
      }
      if (automatic && waiting.expiresAt === dismissedRef.current) return;
      dismiss(null);
      const legacy = legacyPrimaryOf(current);
      const proving = legacy !== null && normalizeEmailAddress(legacy) === normalizeEmailAddress(waiting.address);
      changeFlow({ kind: current.personalEmail ? "change" : proving ? "prove" : "add", waiting });
    } catch {
      // The page works without it; the next load or return asks again.
    }
  }, [changeFlow, dismiss]);

  useEffect(() => {
    if (firstLoadStarted.current) return;
    firstLoadStarted.current = true;
    void load().then(async (loaded) => {
      if (!loaded) return;
      await restoreWaiting(loaded, true);
      const followed = intentRef.current;
      if (followed === null) return;
      intentRef.current = null;
      window.history.replaceState(null, "", RETURN_TO);
      if (flowRef.current !== null || !nudgeApplies(loaded, followed)) return;
      if (followed === "add-personal") changeFlow({ kind: "add" });
      else setPrimaryRequest((count) => count + 1);
    });
  }, [changeFlow, load, restoreWaiting]);

  // Coming back from the mail app is the main case on a phone: the code panel may be closed or the page reloaded.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !payloadRef.current) return;
      void restoreWaiting(payloadRef.current, true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [restoreWaiting]);

  useEffect(() => {
    if (!focusNotice.current || !noticeRef.current) return;
    focusNotice.current = false;
    noticeRef.current.focus();
  }, [notice, payload]);

  const openFlow = useCallback((next: Flow, element: HTMLElement) => {
    trigger.current = element;
    setNotice(null);
    changeFlow(next);
  }, [changeFlow]);

  const closeFlow = useCallback((openCode?: string | null) => {
    if (openCode !== undefined) dismiss(openCode);
    changeFlow(null);
    const element = trigger.current;
    trigger.current = null;
    queueMicrotask(() => {
      if (element?.isConnected) element.focus();
    });
  }, [changeFlow, dismiss]);

  const finish = useCallback(async (detail: string) => {
    changeFlow(null);
    dismiss(null);
    setPrimaryRequest(0);
    trigger.current = null;
    focusNotice.current = true;
    setNotice({ tone: "positive", title: "İşlem tamamlandı", detail });
    await load(true);
  }, [changeFlow, dismiss, load]);

  const csrfRenewed = useCallback(async () => {
    invalidateSudo();
    await load(true);
  }, [invalidateSudo, load]);

  if (loading && !payload) {
    return (
      <section className={`${framedStateCard} session-state`} aria-label={emailCopy.loading}>
        <ActionProgress label={emailCopy.loading} size={72} />
      </section>
    );
  }

  if (problem || !payload) {
    return (
      <RetryableError
        detail={problem?.detail ?? emailCopy.loadFailed.detail}
        onRetry={() => void load()}
        pending={loading}
        title={problem?.title ?? emailCopy.loadFailed.title}
      />
    );
  }

  const busy = flow !== null;
  const callbacks: FlowCallbacks = { ensureSudo, onCsrfRenewed: csrfRenewed, onAuthenticationRequired };
  const personalEmail = payload.personalEmail;
  const legacyPrimary = legacyPrimaryOf(payload);
  // A YTÜ or club address can never become the personal e-mail, so its proof is not offered.
  const legacyRefusal = legacyPrimary !== null ? domainRefusalOf(legacyPrimary) : null;
  // Only a school address proven by the YTÜ link can take over a removed primary personal address.
  const schoolFallback = payload.schoolEmail !== null && payload.verifiedYtu;
  const removeBlocked = payload.primary === "personal" && !schoolFallback;
  const nudge = shownNudge(payload);
  const warned = undeliverableRows(payload, payload.undeliverable);
  const ids = {
    school: `${rowIds}-school`,
    schoolWarning: `${rowIds}-school-warning`,
    personal: `${rowIds}-personal`,
    personalWarning: `${rowIds}-personal-warning`,
    legacy: `${rowIds}-legacy`,
    legacyWarning: `${rowIds}-legacy-warning`,
  };

  return (
    <>
      {notice ? (
        <div ref={noticeRef} className="action-notice security-notice" data-tone={notice.tone} role="status" tabIndex={-1}>
          <strong>{notice.title}</strong>
          <span>{notice.detail}</span>
        </div>
      ) : null}

      {nudge ? (
        <PrimaryEmailNudgeCard
          nudge={nudge}
          personalEmail={personalEmail}
          csrfToken={payload.csrfToken}
          disabled={busy}
          onAct={(which, element) => {
            if (which === "add-personal") openFlow({ kind: "add" }, element);
            else setPrimaryRequest((count) => count + 1);
          }}
          onAuthenticationRequired={onAuthenticationRequired}
        />
      ) : null}

      <SettingsGroup title={emailCopy.school.title}>
        <div className="settings-row" data-has-trailing="" {...rowGroup(ids.school, ids.schoolWarning, warned.school)}>
          <span className="settings-row__icon"><GraduationCap aria-hidden="true" size={19} /></span>
          <span className="settings-row__copy">
            <strong id={ids.school} className="email-address">{payload.schoolEmail ?? emailCopy.school.missing}</strong>
            <small>
              {payload.schoolEmail
                ? payload.verifiedYtu ? emailCopy.school.verifiedDetail : emailCopy.school.unverifiedDetail
                : payload.verifiedYtu ? emailCopy.school.verifiedMissingDetail : emailCopy.school.missingDetail}
            </small>
            {warned.school ? <DeliveryWarning id={ids.schoolWarning} /> : null}
          </span>
          {!payload.verifiedYtu || payload.schoolEmail ? (
            <div className="settings-row__trailing security-row-actions">
              {payload.verifiedYtu ? <StatusBadge tone="positive">{emailCopy.verified}</StatusBadge> : <YtuLink />}
            </div>
          ) : null}
        </div>
      </SettingsGroup>

      <SettingsGroup title={emailCopy.personal.title}>
        {personalEmail ? (
          <div className="settings-row" data-has-trailing="" {...rowGroup(ids.personal, ids.personalWarning, warned.personal)}>
            <span className="settings-row__icon"><Mail aria-hidden="true" size={19} /></span>
            <span className="settings-row__copy">
              <strong id={ids.personal} className="email-address">{personalEmail}</strong>
              <small>{payload.personalEmailVerified ? emailCopy.personal.verifiedDetail : emailCopy.personal.unverifiedDetail}</small>
              {warned.personal ? <DeliveryWarning id={ids.personalWarning} /> : null}
            </span>
            <div className="settings-row__trailing security-row-actions">
              <StatusBadge tone={payload.personalEmailVerified ? "positive" : "warning"}>
                {payload.personalEmailVerified ? emailCopy.verified : emailCopy.unverified}
              </StatusBadge>
              <button
                className="security-action"
                type="button"
                aria-label={`${personalEmail} — ${emailCopy.personal.change}`}
                disabled={busy}
                onClick={(event) => openFlow({ kind: "change" }, event.currentTarget)}
              >
                <Pencil aria-hidden="true" size={15} />
                {emailCopy.personal.change}
              </button>
              <Button
                type="button"
                aria-label={`${personalEmail} — ${emailCopy.personal.remove}`}
                aria-describedby={removeBlocked ? removeBlockedId : undefined}
                disabled={busy || removeBlocked}
                onClick={(event) => openFlow({ kind: "remove" }, event.currentTarget)}
                size="lg"
                variant="destructive"
              >
                <Trash2 aria-hidden="true" size={15} />
                {emailCopy.personal.remove}
              </Button>
            </div>
          </div>
        ) : legacyPrimary ? (
          <>
            <div className="settings-row" data-has-trailing="" {...rowGroup(ids.legacy, ids.legacyWarning, warned.legacy)}>
              <span className="settings-row__icon"><Mail aria-hidden="true" size={19} /></span>
              <span className="settings-row__copy">
                <strong id={ids.legacy} className="email-address">{legacyPrimary}</strong>
                <small id={legacyRefusal ? legacyRefusalId : undefined}>
                  {legacyRefusal ?? emailCopy.legacy.detail}
                </small>
                {warned.legacy ? <DeliveryWarning id={ids.legacyWarning} /> : null}
              </span>
              <div className="settings-row__trailing security-row-actions">
                <StatusBadge tone="warning">{emailCopy.legacy.badge}</StatusBadge>
                <button
                  className="security-action"
                  type="button"
                  aria-label={`${legacyPrimary} — ${emailCopy.legacy.prove}`}
                  aria-describedby={legacyRefusal ? legacyRefusalId : undefined}
                  disabled={busy || legacyRefusal !== null}
                  onClick={(event) => openFlow({ kind: "prove" }, event.currentTarget)}
                >
                  <MailCheck aria-hidden="true" size={15} />
                  {emailCopy.legacy.prove}
                </button>
              </div>
            </div>
            <div className="security-group-actions">
              <button
                className="security-action"
                type="button"
                disabled={busy}
                onClick={(event) => openFlow({ kind: "add" }, event.currentTarget)}
              >
                <Plus aria-hidden="true" size={15} />
                {emailCopy.personal.addAnother}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="settings-row security-empty">
              <span className="settings-row__icon"><Mail aria-hidden="true" size={19} /></span>
              <span className="settings-row__copy">
                <strong>{emailCopy.personal.empty}</strong>
                <small>{emailCopy.personal.emptyDetail}</small>
              </span>
            </div>
            <div className="security-group-actions">
              <button
                className="security-action"
                type="button"
                disabled={busy}
                onClick={(event) => openFlow({ kind: "add" }, event.currentTarget)}
              >
                <Plus aria-hidden="true" size={15} />
                {emailCopy.personal.add}
              </button>
            </div>
          </>
        )}
        {personalEmail && removeBlocked ? (
          <div className="security-group-actions">
            <small id={removeBlockedId} className="security-group-actions__hint">{emailCopy.personal.removeBlocked}</small>
            {!payload.verifiedYtu ? <YtuLink /> : null}
          </div>
        ) : null}
        {dismissed !== null && flow === null ? (
          <div className="security-group-actions">
            <button
              className="security-action"
              type="button"
              onClick={(event) => {
                trigger.current = event.currentTarget;
                void restoreWaiting(payload, false);
              }}
            >
              <MailCheck aria-hidden="true" size={15} />
              {emailCopy.personal.waiting}
            </button>
          </div>
        ) : null}
        {flow && flow.kind !== "remove" ? (
          <PersonalEmailFlow
            key={flow.waiting?.expiresAt ?? flow.kind}
            payload={payload}
            replacing={flow.kind === "change" ? personalEmail : null}
            proving={flow.kind === "prove" ? legacyPrimary : null}
            waiting={flow.waiting}
            onDone={(address) => void finish(
              flow.kind === "change" && personalEmail && !sameAddress(personalEmail, address)
                ? emailCopy.code.replaced(address, personalEmail)
                : flow.kind === "prove"
                  ? emailCopy.code.proven(address)
                  : emailCopy.code.confirmed(address),
            )}
            onCancel={closeFlow}
            {...callbacks}
          />
        ) : null}
      </SettingsGroup>

      {payload.clubEmail ? (
        <SettingsGroup title={emailCopy.club.title}>
          <div className="settings-row">
            <span className="settings-row__icon"><AtSign aria-hidden="true" size={19} /></span>
            <span className="settings-row__copy">
              <strong className="email-address">{payload.clubEmail}</strong>
              <small>{emailCopy.club.detail}</small>
            </span>
          </div>
        </SettingsGroup>
      ) : null}

      <SettingsGroup title={emailCopy.primary.title}>
        <PrimarySelector
          key={`${payload.primary}|${payload.schoolEmail ?? ""}|${personalEmail ?? ""}|${payload.verifiedYtu}|${payload.personalEmailVerified}|${primaryRequest}`}
          payload={payload}
          busy={busy}
          {...(primaryRequest > 0 ? { preselect: "personal" as const } : {})}
          onDone={(address) => void finish(emailCopy.primary.saved(address))}
          {...callbacks}
        />
      </SettingsGroup>

      {flow?.kind === "remove" && personalEmail ? (
        <RemoveDialog
          payload={{ ...payload, personalEmail }}
          onDone={() => void finish(emailCopy.remove.removed)}
          onCancel={() => closeFlow()}
          {...callbacks}
        />
      ) : null}
    </>
  );
}

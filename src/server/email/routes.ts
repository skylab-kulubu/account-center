import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  accountAccessUnavailableResponse,
  authenticationRequiredResponse,
} from "@/server/access-gate/http";
import { noStore, SESSION_COOKIE } from "@/server/auth/http";
import { logAuthEvent, requestCorrelationId } from "@/server/auth/logging";
import { getAuthServices } from "@/server/auth/services";
import { requireAccountSpiSudo } from "@/server/auth/sudo-gate";
import type { BrowserSession } from "@/server/auth/types";
import {
  checkEmailAddress,
  checkEmailCode,
  clubDomainAddressMessage,
  emailAddressMessage,
  emailCodeMessage,
  isPrimaryEmailChoice,
  schoolDomainAddressMessage,
} from "@/lib/email-fields";
import type { PrimaryEmailChoice } from "@/lib/email-fields";
import { isPrimaryEmailNudge, primaryEmailNudgeFor } from "@/lib/primary-email-nudge";
import type { EmailDeliveryPayload } from "@/lib/email-delivery";
import { undeliverableAddresses, undeliverableKinds } from "@/server/email/delivery";
import { emailChangeView, emailView, pendingEmailView } from "@/server/email/view";
import type { EmailChangePayload, EmailPayload, PendingEmailPayload, PrimaryEmailNudgePayload } from "@/server/email/view";
import {
  authenticateMutation,
  failureResponse as accountFailureResponse,
  finish,
  identityRouteCopy,
  isReauthenticationRequired,
  readJsonBody,
} from "@/server/identity/routes";
import { SkyAccountProblem, SkyAccountUnavailableError } from "@/server/sky-account/client";

type Services = ReturnType<typeof getAuthServices>;
type Session = BrowserSession["session"];
type AddressAction = NonNullable<Parameters<typeof logAuthEvent>[0]["addressAction"]>;
type FailureReason = NonNullable<Parameters<typeof logAuthEvent>[0]["reason"]>;


/**
 * Body of the e-mail routes' own non-2xx answers; everything else (session,
 * Sudo mode `428`, lockouts, rate limits, outages, contract drift) is
 * answered exactly like the identity routes. `field` names the rejected
 * input, `attemptsLeft` accompanies a wrong code (`0`: the code is dead and a
 * new one must be requested). No address or code ever appears in an error
 * answer or a log line; the only answer carrying an address is the person's
 * own pending change (`GET …/email/pending`), and no answer carries a code.
 */
export type EmailRouteProblem = {
  error:
    | "invalid_request"
    | "invalid_address"
    | "invalid_code"
    | "no_pending_change"
    | "email_taken"
    /** A YTÜ address offered as the personal e-mail; the `detail` is the page's own sentence. */
    | "email_school_domain"
    /** A club address offered as the personal (`field: "address"`) or primary (`field: "which"`) e-mail. */
    | "email_club_domain"
    | "email_not_verified"
    | "no_fallback_email"
    | "email_not_sent"
    /**
     * The SPI refused another code with `429`: its code budget (three an hour
     * per person) or the `mutation` budget it shares with the other account
     * changes (30 per 15 minutes, claimed first). The answer does not say
     * which, so neither does the `detail`.
     */
    | "code_limit"
    | "rate_limited";
  detail: string;
  field?: "address" | "code" | "which";
  attemptsLeft?: number;
  retryAfter?: number;
};


export const emailRouteCopy = {
  refusedAddress: "Bu adres kullanılamıyor: geçerli bir e-posta adresi değil ya da zaten hesabında kayıtlı.",
  codeLimit: "Şu anda yeni doğrulama kodu istenemiyor: bir saatte en fazla üç kod gönderilir, kısa sürede yapılan hesap değişikliklerinin de bir sınırı var.",
  invalidChoice: "Birincil adres için okul ya da kişisel e-postanı seç.",
} as const;
const copy = emailRouteCopy;

/** An input refused before anything was sent upstream. */
class EmailFieldError extends Error {
  constructor(
    readonly field: "address" | "code" | "which",
    readonly detail: string,
  ) {
    super(`The e-mail field ${field} is invalid.`);
    this.name = "EmailFieldError";
  }
}

/** `429 rate_limited` of `email/change-request`: another code was refused, by whichever SPI budget ran out. */
class CodeLimitError extends Error {
  constructor(readonly retryAfter: number | null) {
    super("The SPI refused another e-mail code.");
    this.name = "CodeLimitError";
  }
}

function problemResponse(status: number, problem: EmailRouteProblem, headers: Record<string, string> = {}) {
  return noStore(NextResponse.json(problem, { status, headers }));
}

/**
 * Maps a failure to the browser answer: the e-mail problems first, then the
 * identity routes' mapping for everything they share (an ended session, a
 * proof the SPI rejects, malformed bodies, lockouts, rate limits, outages,
 * drift).
 */
function failureResponse(request: NextRequest, services: Services, session: Session, error: unknown) {
  if (error instanceof EmailFieldError) {
    return problemResponse(400, {
      error: error.field === "address" ? "invalid_address" : "invalid_request",
      detail: error.detail,
      field: error.field,
    });
  }
  if (error instanceof CodeLimitError) {
    return problemResponse(429, {
      error: "code_limit",
      detail: copy.codeLimit,
      ...(error.retryAfter !== null ? { retryAfter: error.retryAfter } : {}),
    }, error.retryAfter !== null && error.retryAfter > 0 ? { "Retry-After": String(error.retryAfter) } : {});
  }
  if (error instanceof SkyAccountProblem) {
    switch (error.code) {
      case "invalid_email_code":
        return problemResponse(400, {
          error: "invalid_code",
          detail: error.detail,
          ...(error.attemptsLeft !== null ? { attemptsLeft: error.attemptsLeft } : {}),
        });
      case "no_pending_email_change":
        return problemResponse(404, { error: "no_pending_change", detail: error.detail });
      case "email_taken":
        return problemResponse(409, { error: "email_taken", detail: error.detail, field: "address" });
      case "email_school_domain":
        return problemResponse(400, { error: "email_school_domain", detail: schoolDomainAddressMessage, field: "address" });
      case "email_club_domain":
        return error.field === "which"
          ? problemResponse(400, { error: "email_club_domain", detail: error.detail, field: "which" })
          : problemResponse(400, { error: "email_club_domain", detail: clubDomainAddressMessage, field: "address" });
      case "email_not_verified":
        return problemResponse(409, { error: "email_not_verified", detail: error.detail });
      case "no_fallback_email":
        return problemResponse(409, { error: "no_fallback_email", detail: error.detail });
      case "email_not_sent":
        return problemResponse(503, { error: "email_not_sent", detail: error.detail }, { "Retry-After": "60" });
      case "invalid_request":
        if (error.field === "address") {
          return problemResponse(400, { error: "invalid_address", detail: copy.refusedAddress, field: "address" });
        }
        break;
      default:
        break;
    }
  }
  return accountFailureResponse(request, services, session, error);
}

type EmailField = EmailFieldError["field"];

function isEmailField(value: unknown): value is EmailField {
  return value === "address" || value === "code" || value === "which";
}

/** A refused input is the person's field error, named like the identity routes name theirs; never contract drift. */
function fieldReason(field: EmailField): FailureReason {
  switch (field) {
    case "address":
      return "invalid_address";
    case "code":
      return "invalid_code";
    case "which":
      return "invalid_primary";
  }
}

function failureReason(error: unknown): FailureReason {
  if (isReauthenticationRequired(error)) return "invalid_token";
  if (error instanceof EmailFieldError) return fieldReason(error.field);
  if (error instanceof CodeLimitError) return "rate_limited";
  if (error instanceof SkyAccountProblem) {
    switch (error.code) {
      case "sudo_required":
      case "sudo_expired":
        return "sudo_rejected_upstream";
      case "invalid_email_code":
        return error.attemptsLeft === 0 ? "code_exhausted" : "invalid_code";
      case "no_pending_email_change":
        return "no_pending_change";
      case "email_taken":
        return "email_taken";
      case "email_school_domain":
        return "email_school_domain";
      case "email_club_domain":
        return "email_club_domain";
      case "email_not_verified":
        return "email_not_verified";
      case "no_fallback_email":
        return "no_fallback_email";
      case "email_not_sent":
        return "email_not_sent";
      case "invalid_request":
        return isEmailField(error.field) ? fieldReason(error.field) : "contract_blocked";
      case "rate_limited":
        return "rate_limited";
      case "user_temporarily_locked":
      case "user_disabled":
        return "user_locked";
      case "unmanaged_attributes_enabled":
      case "protected_attribute_editable":
        return "provider_unavailable";
      default:
        return "contract_blocked";
    }
  }
  if (error instanceof SkyAccountUnavailableError) return "provider_unavailable";
  return "contract_blocked";
}

/** The shared rule (`src/lib/email-fields.ts`): trimmed, lower-cased, obviously an address. */
function requireAddress(value: unknown) {
  const check = checkEmailAddress(value);
  if (!check.ok) throw new EmailFieldError("address", emailAddressMessage);
  return check.value;
}

/** Six digits; the spaces a copy from the mail inserts are dropped. Anything else never reaches the SPI, so it costs no attempt. */
function requireCode(value: unknown) {
  const check = checkEmailCode(value);
  if (!check.ok) throw new EmailFieldError("code", emailCodeMessage);
  return check.value;
}

function requireChoice(value: unknown): PrimaryEmailChoice {
  const which = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!isPrimaryEmailChoice(which)) throw new EmailFieldError("which", copy.invalidChoice);
  return which;
}

type BearerAuth = { accessToken: string };
type SudoAuth = BearerAuth & { sudoToken: string };
type Operate<Auth extends BearerAuth> = (services: Services, auth: Auth) => Promise<NextResponse>;

/**
 * Runs one e-mail mutation: exact origin, session CSRF, access gate and
 * session first; then, for every action except the code confirmation, the
 * Sudo mode gate (`428` when no proof with SPI material is fresh); then the
 * local budget (`email_confirm` for codes, `email_mutation` otherwise); only
 * then the body is read and the SPI called. Every answer carries a rotated
 * handle when one was issued. Logs name the action and a fixed reason only.
 */
function emailMutation(request: NextRequest, action: "confirm", operate: Operate<BearerAuth>): Promise<NextResponse>;
function emailMutation(
  request: NextRequest,
  action: Exclude<AddressAction, "confirm">,
  operate: Operate<SudoAuth>,
): Promise<NextResponse>;
async function emailMutation(
  request: NextRequest,
  action: AddressAction,
  operate: Operate<BearerAuth> | Operate<SudoAuth>,
): Promise<NextResponse> {
  const services = getAuthServices();
  const requestId = requestCorrelationId(request);
  const log = (outcome: "success" | "failure", reason?: FailureReason) => logAuthEvent({
    event: "email_action",
    requestId,
    outcome,
    ...(reason ? { reason } : {}),
    addressAction: action,
  });
  const authorization = await authenticateMutation(request, services);
  if (!authorization.ok) return authorization.response;
  const session = authorization.value.session;
  try {
    let sudo: Pick<SudoAuth, "sudoToken"> | null = null;
    if (action !== "confirm") {
      const gate = await requireAccountSpiSudo(services, session, { requestId });
      if (!gate.ok) {
        log("failure", gate.reason === "spi_token_required" ? "spi_token_required" : "sudo_required");
        return finish(gate.response, authorization.value);
      }
      sudo = { sudoToken: gate.proof.sudoToken };
    }
    const limit = await services.anonymousRateLimit.consumeKey(
      action === "confirm" ? "email_confirm" : "email_mutation",
      session.id,
    );
    if (!limit.allowed) {
      log("failure", "rate_limited");
      return finish(problemResponse(429, {
        error: "rate_limited",
        detail: identityRouteCopy.tooManyAttempts,
        retryAfter: limit.retryAfterSeconds,
      }, { "Retry-After": String(limit.retryAfterSeconds) }), authorization.value);
    }
    const accessToken = await services.account.accessToken(session);
    // The overloads guarantee a sudo-carrying `operate` only for the actions the gate above served.
    const response = await (operate as Operate<BearerAuth>)(services, { accessToken, ...sudo });
    log("success");
    return finish(response, authorization.value);
  } catch (error) {
    log("failure", failureReason(error));
    return finish(
      await failureResponse(request, services, session, error),
      authorization.value,
      isReauthenticationRequired(error),
    );
  }
}

/**
 * The e-mail page's reads: the session cookie only (no CSRF proof, no Sudo
 * mode, no budget, no log line), then one SPI read with the session's bearer.
 */
async function emailRead(
  request: NextRequest,
  read: (services: Services, session: Session, auth: BearerAuth) => Promise<NextResponse>,
) {
  const services = getAuthServices();
  const requestId = requestCorrelationId(request);
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();

  const session = authorization.value.session;
  try {
    const accessToken = await services.account.accessToken(session);
    return await read(services, session, { accessToken });
  } catch (error) {
    return failureResponse(request, services, session, error);
  }
}

/**
 * How long `GET /api/account/email` waits for SkyNotify's delivery state; the
 * addresses are answered without the warning when SkyNotify is slower.
 */
const EMAIL_PAGE_DELIVERY_BUDGET_MS = 1_500;

/**
 * `GET /api/account/email`: both addresses, the primary, the CSRF proof, the
 * K4c nudge and which addresses SkyNotify no longer mails. The nudge and the
 * delivery state are optional: when the person's dismissals cannot be read
 * the page shows no nudge rather than one they may have dismissed, and when
 * SkyNotify cannot be asked it shows no warning.
 */
export function emailRoute(request: NextRequest) {
  return emailRead(request, async (services, session, auth) => {
    const [identity, dismissed, undeliverable] = await Promise.all([
      services.skyAccount.identity(auth),
      services.noticeDismissals.list(session.subject).catch(() => null),
      undeliverableAddresses(services, session, auth.accessToken, { budgetMs: EMAIL_PAGE_DELIVERY_BUDGET_MS }),
    ]);
    const view = emailView(identity);
    const payload: EmailPayload = {
      ...view,
      csrfToken: services.sessions.csrfToken(session.id),
      primaryEmailNudge: dismissed === null ? null : primaryEmailNudgeFor(identity, dismissed),
      undeliverable: undeliverableKinds(undeliverable.addresses, view),
    };
    return noStore(NextResponse.json(payload));
  });
}

/**
 * `GET /api/account/email/nudge`: the overview's K4c nudge alone, read with
 * the session cookie like the other reads. It is advice and never in the
 * way: once the session is known, any failure (the bearer, the SPI, the
 * dismissal store) is answered `200 { primaryEmailNudge: null }`, and unlike
 * the e-mail page's own reads it never ends the session.
 */
export async function primaryEmailNudgeRoute(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId: requestCorrelationId(request) },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();

  const session = authorization.value.session;
  const none: PrimaryEmailNudgePayload = { primaryEmailNudge: null };
  try {
    const accessToken = await services.account.accessToken(session);
    const [identity, dismissed] = await Promise.all([
      services.skyAccount.identity({ accessToken }),
      services.noticeDismissals.list(session.subject),
    ]);
    const nudge = primaryEmailNudgeFor(identity, dismissed);
    const payload: PrimaryEmailNudgePayload = nudge === null ? none : {
      primaryEmailNudge: nudge,
      personalEmail: nudge === "make-personal-primary" ? identity.personalEmail : null,
      csrfToken: services.sessions.csrfToken(session.id),
    };
    return noStore(NextResponse.json(payload));
  } catch {
    return noStore(NextResponse.json(none));
  }
}

/**
 * `GET /api/account/email/delivery`: the overview's line, only which kinds
 * of the person's addresses SkyNotify no longer mails (never SkyNotify's
 * addresses or dates). Like the nudge it never ends the session: once the
 * session is known, any failure is `200 { undeliverable: [] }`. The
 * addresses are read from the SPI only when SkyNotify named any.
 */
export async function emailDeliveryRoute(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await services.sessionAccess.authenticate(
    request.cookies.get(SESSION_COOKIE)?.value,
    { requestId: requestCorrelationId(request) },
  );
  if (authorization.status === "unavailable") return accountAccessUnavailableResponse();
  if (authorization.status === "blocked") return authenticationRequiredResponse(true);
  if (authorization.status !== "active") return authenticationRequiredResponse();

  const session = authorization.value.session;
  let payload: EmailDeliveryPayload = { undeliverable: [] };
  try {
    const accessToken = await services.account.accessToken(session);
    const read = await undeliverableAddresses(services, session, accessToken);
    if (read.addresses.length > 0) {
      // The token SkyNotify accepted: after its 401 that is the refreshed one, which the SPI accepts too.
      const identity = await services.skyAccount.identity({ accessToken: read.accessToken });
      payload = { undeliverable: undeliverableKinds(read.addresses, emailView(identity)) };
    }
  } catch {
    // No warning; the overview works without it.
  }
  return noStore(NextResponse.json(payload));
}

/**
 * `GET /api/account/email/pending`: the change still waiting for its code
 * (address, deadline, tries left), read from `GET email/pending` without
 * consuming it, so a page reloaded between the mail and the code shows the
 * code box again. `200 { pending: null }` when nothing waits: an empty answer,
 * not an error, because the page asks on every load.
 */
export function pendingEmailChangeRoute(request: NextRequest) {
  return emailRead(request, async (services, _session, auth) => {
    const pending = await services.skyAccount.pendingEmailChange(auth);
    const payload: PendingEmailPayload = { pending: pending === null ? null : pendingEmailView(pending, Date.now()) };
    return noStore(NextResponse.json(payload));
  });
}

/**
 * `POST /api/account/email/change-request`: `{ address }` → Sudo mode gate →
 * sky-account `POST email/change-request`. `202 { expiresAt }`: the code is
 * in the mail and the page asks for it; nothing about the person changed yet.
 * A second request replaces the first (its code dies); the SPI mails at most
 * three codes an hour, and its `429` does not say whether that budget or the
 * shared `mutation` budget refused the request.
 */
export function requestEmailChangeRoute(request: NextRequest) {
  return emailMutation(request, "change_request", async (services, auth) => {
    const body = await readJsonBody(request);
    const address = requireAddress(body.address);
    let change;
    try {
      change = await services.skyAccount.requestEmailChange(auth, { address });
    } catch (error) {
      // The SPI's 429 is the same for its code budget (three an hour) and the shared `mutation` budget.
      if (error instanceof SkyAccountProblem && error.code === "rate_limited") throw new CodeLimitError(error.retryAfter);
      throw error;
    }
    const payload: EmailChangePayload = emailChangeView(change, Date.now());
    return noStore(NextResponse.json(payload, { status: 202 }));
  });
}

/**
 * `POST /api/account/email/confirm`: `{ code }` → sky-account
 * `POST email/confirm` with the session's bearer only (no Sudo mode: the
 * code proves the address and the SPI matches it only against this person's
 * own pending change). `204`; the page re-reads `GET /api/account/email`.
 */
export function confirmEmailRoute(request: NextRequest) {
  return emailMutation(request, "confirm", async (services, auth) => {
    const body = await readJsonBody(request);
    const code = requireCode(body.code);
    await services.skyAccount.confirmEmail(auth, { code });
    return noStore(new NextResponse(null, { status: 204 }));
  });
}

/** `POST /api/account/email/primary`: `{ which: "school" | "personal" }` → Sudo mode gate → `POST email/primary`. `204`. */
export function setPrimaryEmailRoute(request: NextRequest) {
  return emailMutation(request, "primary", async (services, auth) => {
    const body = await readJsonBody(request);
    const which = requireChoice(body.which);
    await services.skyAccount.setPrimaryEmail(auth, { which });
    return noStore(new NextResponse(null, { status: 204 }));
  });
}

/**
 * `DELETE /api/account/email/personal` → Sudo mode gate →
 * `DELETE email/personal`. `204`. A primary personal address is kept
 * (`409 no_fallback_email`) when no proven school address can take over.
 */
export function removePersonalEmailRoute(request: NextRequest) {
  return emailMutation(request, "remove", async (services, auth) => {
    await services.skyAccount.removePersonalEmail(auth);
    return noStore(new NextResponse(null, { status: 204 }));
  });
}

/**
 * `POST /api/account/email/nudge/dismiss`: `{ nudge }` → the K4c nudge stays
 * dismissed for this person on every device. Exact origin, session CSRF,
 * access gate and session; no Sudo mode, no SPI call and no budget, because
 * it changes nothing about the account and writes at most one row per nudge
 * (idempotent). `204`, also when it was already dismissed.
 */
export async function dismissPrimaryEmailNudgeRoute(request: NextRequest) {
  const services = getAuthServices();
  const authorization = await authenticateMutation(request, services);
  if (!authorization.ok) return authorization.response;
  const session = authorization.value.session;
  try {
    const body = await readJsonBody(request);
    if (!isPrimaryEmailNudge(body.nudge)) {
      return finish(problemResponse(400, { error: "invalid_request", detail: identityRouteCopy.invalidRequest }), authorization.value);
    }
    await services.noticeDismissals.dismiss(session.subject, body.nudge);
    return finish(noStore(new NextResponse(null, { status: 204 })), authorization.value);
  } catch (error) {
    return finish(await accountFailureResponse(request, services, session, error), authorization.value);
  }
}

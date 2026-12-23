import "server-only";

import { randomUUID } from "node:crypto";
import { CoreAccountDeletionUnauthorizedError } from "@/server/account-deletion/core-gateway";
import { constantTimeEqual, hmacSha256, randomOpaqueValue, sha256 } from "@/server/auth/crypto";
import type { SecretCipher } from "@/server/auth/crypto";
import { SUDO_FRESHNESS_MARGIN_SECONDS } from "@/server/auth/sudo";
import type { ActiveSession } from "@/server/auth/types";
import type {
  AcceptedAccountDeletionIntent,
  AccountDeletionRepository,
  AwaitingConfirmationIntent,
  CoreAccountDeletionGateway,
  CoreAccountDeletionStatus,
  LocalRecoveryIntent,
  ReauthenticatedDeletionInput,
  SubjectSessionRevoker,
} from "@/server/account-deletion/types";

/** An intent never outlives this, whatever deadline the sudo proof carries (sky-account issues five-minute tokens). */
const FRESH_AUTH_WINDOW_MS = 5 * 60 * 1_000;
/**
 * An intent also ends this long before the sealed bearer does. Core answers
 * a replay of a key it already accepted without introspecting the sudo proof
 * (whose Keycloak session the deletion closes), but it still verifies the
 * bearer, against its own clock; thirty seconds is more than any skew
 * between the two services.
 */
const BEARER_FRESHNESS_MARGIN_MS = 30 * 1_000;
/**
 * How long the bearer sealed into an intent should still be valid when
 * `prepare` fetches it: the longest window plus the margin. The session
 * refreshes a bearer that would lapse sooner.
 */
export const ACCOUNT_DELETION_BEARER_VALIDITY_MS = FRESH_AUTH_WINDOW_MS + BEARER_FRESHNESS_MARGIN_MS;
const REFERENCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CORE_RECEIPT_PATTERN = /^adr_[A-Za-z0-9_-]{43}$/;
const CONFIRMATION = "HESABIMI SİL";

export class AccountDeletionProofError extends Error {
  constructor(message = "The account deletion proof is invalid or expired.") {
    super(message);
    this.name = "AccountDeletionProofError";
  }
}

/** The typed confirmation is not the literal text; the proof itself was not looked at. */
export class AccountDeletionConfirmationMismatchError extends Error {
  constructor() {
    super("The confirmation text does not match.");
    this.name = "AccountDeletionConfirmationMismatchError";
  }
}

/**
 * Core refused the intake credentials (`401 invalid_end_user_token`): in
 * practice the sudo proof, which core introspects at the realm and which
 * lapses with its five-minute token or the Keycloak session. Nothing was
 * accepted, so the person proves themselves again and starts over.
 */
export class AccountDeletionSudoRejectedError extends Error {
  constructor() {
    super("Core refused the Sudo mode proof for account deletion.");
    this.name = "AccountDeletionSudoRejectedError";
  }
}

/**
 * Core refused the sealed credentials on a recovery replay, after an earlier
 * attempt whose answer was lost. Core answers a replay of a key it already
 * accepted from the stored request, so the refusal is about the credentials,
 * not the deletion: whether the earlier attempt was accepted is unknown, and
 * the same credentials cannot find out. The person is told the request may
 * already be under way, never that nothing changed.
 */
export class AccountDeletionOutcomeUnknownError extends Error {
  constructor() {
    super("Core refused the credentials sealed for account deletion recovery.");
    this.name = "AccountDeletionOutcomeUnknownError";
  }
}

/**
 * The status route was asked about an intent whose typed confirmation was
 * never recorded. The local receipt reaches the browser at `prepare`, before
 * the confirmation, so it alone must never start a deletion: the route
 * answers as if there were no request and core is not called.
 */
export class AccountDeletionUnconfirmedError extends Error {
  constructor() {
    super("The account deletion intent has not been confirmed.");
    this.name = "AccountDeletionUnconfirmedError";
  }
}

export class AccountDeletionUnavailableError extends Error {
  constructor() {
    super("Account deletion is temporarily unavailable.");
    this.name = "AccountDeletionUnavailableError";
  }
}

/**
 * Which of the orchestrator's errors `error` is, read from the fixed `name`
 * each one sets rather than from `instanceof`. The orchestrator lives in the
 * services cached on `globalThis` (`getAuthServices`), and under `next dev` a
 * route can be compiled against a newer copy of this module than the one
 * that built it: the classes then differ while the names do not.
 */
export function accountDeletionErrorKind(error: unknown) {
  if (!(error instanceof Error)) return null;
  switch (error.name) {
    case "AccountDeletionProofError":
      return "proof" as const;
    case "AccountDeletionConfirmationMismatchError":
      return "confirmation_mismatch" as const;
    case "AccountDeletionSudoRejectedError":
      return "sudo_rejected" as const;
    case "AccountDeletionUnavailableError":
      return "unavailable" as const;
    case "AccountDeletionOutcomeUnknownError":
      return "outcome_unknown" as const;
    case "AccountDeletionUnconfirmedError":
      return "unconfirmed" as const;
    default:
      return null;
  }
}

/**
 * Whether the request waits for an operator to carry out a service's step by
 * hand, as core says in the answer just read; only while the stored status
 * is that same manual intervention. Not stored: it is read afresh with every
 * status.
 */
function awaitingManualStep(saved: AcceptedAccountDeletionIntent, current: CoreAccountDeletionStatus) {
  return saved.status === "manual_intervention" &&
    current.status === "manual_intervention" &&
    current.awaitingManualStep === true;
}

function publicStatus(intent: AcceptedAccountDeletionIntent) {
  return {
    status: intent.status,
    partial: intent.partial,
    // The status page names the request's last day from it (30 days).
    requestedAt: intent.requestedAt.toISOString(),
    updatedAt: intent.updatedAt.toISOString(),
    completedAt: intent.completedAt?.toISOString() ?? null,
    receiptExpiresAt: intent.receiptExpiresAt?.toISOString() ?? null,
  };
}

export class AccountDeletionOrchestrator {
  constructor(
    private readonly repository: AccountDeletionRepository,
    private readonly core: CoreAccountDeletionGateway,
    private readonly sessions: SubjectSessionRevoker,
    private readonly cipher: SecretCipher,
    private readonly hmacSecret: Buffer,
    private readonly clock: () => Date = () => new Date(),
    /** Account Center's own per-person data beside the sessions: the dismissed e-mail nudges (K4c). */
    private readonly localSubjectData: { forget(subject: string): Promise<void> } | null = null,
  ) {}

  /**
   * Seals the bearer and the session's Sudo mode proof into a durable intent
   * awaiting the typed confirmation. The intent lives no longer than the
   * proof (minus the vault's freshness margin) nor the bearer (minus
   * BEARER_FRESHNESS_MARGIN_MS), so neither the confirmation nor a recovery
   * replay can present a sudo token or a bearer core would call expired.
   */
  async createReauthenticatedIntent(input: ReauthenticatedDeletionInput) {
    const now = this.clock();
    const deadline = Math.min(
      input.sudo.expiresAt.getTime() - SUDO_FRESHNESS_MARGIN_SECONDS * 1_000,
      input.accessTokenExpiresAt.getTime() - BEARER_FRESHNESS_MARGIN_MS,
      now.getTime() + FRESH_AUTH_WINDOW_MS,
    );
    if (!Number.isFinite(deadline) || deadline <= now.getTime()) {
      throw new AccountDeletionProofError("A fresh Sudo mode proof is required.");
    }
    if (!input.accessToken || !input.sudo.sudoToken) {
      throw new AccountDeletionProofError("Fresh identity tokens are required.");
    }
    const id = randomUUID();
    const proofReference = randomOpaqueValue();
    const localReceipt = randomOpaqueValue();
    const proofHash = sha256(proofReference);
    const intent = await this.repository.saveReauthentication({
      id,
      stage: "awaiting_confirmation",
      subjectDigest: hmacSha256(this.hmacSecret, "account-deletion-subject", input.session.subject),
      sessionId: input.session.id,
      proofHash,
      localReceiptHash: sha256(localReceipt),
      encryptedIdentityTokens: this.cipher.encrypt(
        { accessToken: input.accessToken, sudoToken: input.sudo.sudoToken },
        this.#identityRecoveryAad(input.session.id, proofHash),
      ),
      confirmedAt: null,
      freshUntil: new Date(deadline),
      createdAt: now,
      updatedAt: now,
    });
    return { proofReference, localReceipt, freshUntil: intent.freshUntil };
  }

  #idempotencyKey(intentId: string) {
    return hmacSha256(this.hmacSecret, "account-deletion-idempotency", intentId).toString("base64url");
  }

  #identityRecoveryAad(sessionId: string, proofHash: Buffer) {
    return `account-deletion:identity:${sessionId}:${proofHash.toString("base64url")}`;
  }

  #coreReceiptRecoveryAad(intentId: string) {
    return `account-deletion:core-receipt:${intentId}`;
  }

  #decryptRecoveryTokens(intent: AwaitingConfirmationIntent) {
    try {
      const value = this.cipher.decrypt<{ accessToken?: unknown; sudoToken?: unknown }>(
        intent.encryptedIdentityTokens,
        this.#identityRecoveryAad(intent.sessionId, intent.proofHash),
      );
      // An intent sealed before the sudo proof (an ID token instead) has no
      // `sudoToken` and is unusable: core is never called without the proof.
      if (
        typeof value.accessToken !== "string" || !value.accessToken ||
        typeof value.sudoToken !== "string" || !value.sudoToken
      ) throw new Error();
      return { accessToken: value.accessToken, sudoToken: value.sudoToken };
    } catch {
      throw new AccountDeletionUnavailableError();
    }
  }

  #decryptRecoveryReceipt(intent: LocalRecoveryIntent) {
    try {
      const value = this.cipher.decrypt<{ receipt?: unknown }>(
        intent.encryptedCoreReceipt,
        this.#coreReceiptRecoveryAad(intent.id),
      );
      if (typeof value.receipt !== "string" || !CORE_RECEIPT_PATTERN.test(value.receipt)) {
        throw new Error();
      }
      return value.receipt;
    } catch {
      throw new AccountDeletionUnavailableError();
    }
  }

  #encryptedCoreReceipt(intentId: string, receipt: string) {
    return this.cipher.encrypt({ receipt }, this.#coreReceiptRecoveryAad(intentId));
  }

  async #acceptCore(
    intent: AwaitingConfirmationIntent,
    status: CoreAccountDeletionStatus,
  ) {
    if (!CORE_RECEIPT_PATTERN.test(status.receipt)) throw new AccountDeletionUnavailableError();
    const saved = await this.repository.acceptCore(
      intent,
      status,
      sha256(status.receipt),
      this.#encryptedCoreReceipt(intent.id, status.receipt),
    );
    if (!saved) throw new AccountDeletionUnavailableError();
    return { saved, receipt: status.receipt };
  }

  async #refreshLocalRecovery(
    intent: LocalRecoveryIntent,
    status: CoreAccountDeletionStatus,
  ) {
    if (!CORE_RECEIPT_PATTERN.test(status.receipt)) throw new AccountDeletionUnavailableError();
    if (!intent.coreReceiptHash.equals(sha256(status.receipt))) {
      throw new AccountDeletionUnavailableError();
    }
    const saved = await this.repository.refreshLocalRecovery(
      intent,
      status,
      this.#encryptedCoreReceipt(intent.id, status.receipt),
    );
    if (!saved) throw new AccountDeletionUnavailableError();
    return { saved, receipt: status.receipt };
  }

  async #recordCoreReceipt(
    intent: AcceptedAccountDeletionIntent,
    status: CoreAccountDeletionStatus,
  ) {
    if (
      !CORE_RECEIPT_PATTERN.test(status.receipt) ||
      !intent.coreReceiptHash.equals(sha256(status.receipt))
    ) throw new AccountDeletionUnavailableError();
    const saved = await this.repository.recordCoreReceiptStatus(intent, status);
    if (!saved) throw new AccountDeletionUnavailableError();
    return { saved, receipt: status.receipt };
  }

  async #revokeLocalSessionsBeforeAccepting(intent: AwaitingConfirmationIntent) {
    try {
      await this.sessions.revokeSubjectSessionsBySessionId(intent.sessionId);
    } catch {
      throw new AccountDeletionUnavailableError();
    }
  }

  async submit(input: {
    session: ActiveSession;
    proofReference: string;
    localReceipt: string;
    confirmation: string;
  }) {
    if (input.confirmation !== CONFIRMATION) {
      throw new AccountDeletionConfirmationMismatchError();
    }
    if (!REFERENCE_PATTERN.test(input.proofReference) || !REFERENCE_PATTERN.test(input.localReceipt)) {
      throw new AccountDeletionProofError();
    }
    const intent = await this.repository.findAwaitingByProof(
      sha256(input.proofReference),
      input.session.id,
      this.clock(),
    );
    if (!intent || !intent.localReceiptHash.equals(sha256(input.localReceipt))) {
      throw new AccountDeletionProofError();
    }
    const expectedSubject = hmacSha256(
      this.hmacSecret,
      "account-deletion-subject",
      input.session.subject,
    );
    if (!intent.subjectDigest.equals(expectedSubject)) throw new AccountDeletionProofError();

    // The typed confirmation is recorded before core hears anything. It is
    // what lets the status route recover this intent if core's answer is
    // lost, and nothing else does (A7d).
    let confirmed: AwaitingConfirmationIntent | null;
    try {
      confirmed = await this.repository.confirm(intent, this.clock());
    } catch {
      throw new AccountDeletionUnavailableError();
    }
    if (!confirmed) throw new AccountDeletionProofError();

    // The person's own preferences go as soon as the deletion is confirmed:
    // this is the last request that still carries their subject (a recovery
    // replay only has the receipt). Best effort; a refusal by core below
    // only means a dismissed nudge shows again.
    await this.localSubjectData?.forget(input.session.subject).catch(() => undefined);

    let status: CoreAccountDeletionStatus;
    try {
      status = await this.core.initiate({
        ...this.#decryptRecoveryTokens(confirmed),
        idempotencyKey: this.#idempotencyKey(confirmed.id),
      });
    } catch (error) {
      if (error instanceof AccountDeletionUnavailableError) throw error;
      // A refusal is certain (core checks the credentials before anything
      // durable happens); every other failure may hide an acceptance and stays
      // on the idempotent recovery path. The refused confirmation is voided,
      // so the status route cannot replay what the person was told changed
      // nothing; if that write fails, a replay only meets the same refusal.
      if (error instanceof CoreAccountDeletionUnauthorizedError) {
        await this.repository.withdrawConfirmation(confirmed).catch(() => undefined);
        throw new AccountDeletionSudoRejectedError();
      }
      throw new AccountDeletionUnavailableError();
    }
    await this.#revokeLocalSessionsBeforeAccepting(confirmed);
    const { saved, receipt } = await this.#acceptCore(confirmed, status);
    return { ...publicStatus(saved), receipt };
  }

  async status(receipt: string) {
    if (!REFERENCE_PATTERN.test(receipt) && !CORE_RECEIPT_PATTERN.test(receipt)) return null;
    const intent = await this.repository.findByReceipt(sha256(receipt), this.clock());
    if (!intent) return null;
    // Only a submit that recorded the typed confirmation is recovered; the
    // local receipt alone exists from `prepare` on and proves nothing.
    if (intent.stage === "awaiting_confirmation" && intent.confirmedAt === null) {
      throw new AccountDeletionUnconfirmedError();
    }
    let current: CoreAccountDeletionStatus;
    let recorded: { saved: AcceptedAccountDeletionIntent; receipt: string };
    try {
      if (intent.stage === "awaiting_confirmation") {
        try {
          current = await this.core.initiate({
            ...this.#decryptRecoveryTokens(intent),
            idempotencyKey: this.#idempotencyKey(intent.id),
          });
        } catch (error) {
          if (error instanceof CoreAccountDeletionUnauthorizedError) {
            throw new AccountDeletionOutcomeUnknownError();
          }
          throw error;
        }
        await this.#revokeLocalSessionsBeforeAccepting(intent);
        recorded = await this.#acceptCore(intent, current);
      } else if (intent.stage === "local_recovery") {
        const usedCoreReceipt = intent.coreReceiptHash.equals(sha256(receipt));
        const coreReceipt = usedCoreReceipt ? receipt : this.#decryptRecoveryReceipt(intent);
        current = await this.core.status(coreReceipt);
        recorded = usedCoreReceipt
          ? await this.#recordCoreReceipt(intent, current)
          : await this.#refreshLocalRecovery(intent, current);
      } else {
        current = await this.core.status(receipt);
        recorded = await this.#recordCoreReceipt(intent, current);
      }
    } catch (error) {
      if (
        error instanceof AccountDeletionUnavailableError ||
        error instanceof AccountDeletionOutcomeUnknownError
      ) throw error;
      throw new AccountDeletionUnavailableError();
    }
    return {
      ...publicStatus(recorded.saved),
      awaitingManualStep: awaitingManualStep(recorded.saved, current),
      receipt: recorded.receipt,
    };
  }

  async retry(receipt: string) {
    if (!CORE_RECEIPT_PATTERN.test(receipt)) throw new AccountDeletionProofError();
    const intent = await this.repository.findByReceipt(sha256(receipt), this.clock());
    if (
      !intent ||
      intent.stage === "awaiting_confirmation" ||
      !intent.coreReceiptHash.equals(sha256(receipt)) ||
      intent.status !== "manual_intervention"
    ) {
      throw new AccountDeletionProofError();
    }
    let current: CoreAccountDeletionStatus;
    try {
      current = await this.core.retry(receipt);
    } catch {
      throw new AccountDeletionUnavailableError();
    }
    const { saved, receipt: coreReceipt } = await this.#recordCoreReceipt(intent, current);
    return { ...publicStatus(saved), awaitingManualStep: awaitingManualStep(saved, current), receipt: coreReceipt };
  }

  receiptCsrfToken(receipt: string) {
    if (!CORE_RECEIPT_PATTERN.test(receipt)) throw new AccountDeletionProofError();
    return hmacSha256(this.hmacSecret, "account-deletion-receipt-csrf", receipt)
      .toString("base64url");
  }

  verifyReceiptCsrf(receipt: string, candidate: string | undefined) {
    if (!candidate || candidate.length > 128 || !CORE_RECEIPT_PATTERN.test(receipt)) return false;
    return constantTimeEqual(this.receiptCsrfToken(receipt), candidate);
  }
}

// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { AesGcmSecretCipher } from "@/server/auth/crypto";
import {
  CoreAccountDeletionUnauthorizedError,
  CoreAccountDeletionUnavailableError,
} from "@/server/account-deletion/core-gateway";
import {
  AccountDeletionOrchestrator,
  AccountDeletionOutcomeUnknownError,
  AccountDeletionConfirmationMismatchError,
  AccountDeletionProofError,
  AccountDeletionSudoRejectedError,
  AccountDeletionUnavailableError,
  AccountDeletionUnconfirmedError,
} from "@/server/account-deletion/orchestrator";
import type {
  AcceptedAccountDeletionIntent,
  AccountDeletionIntent,
  AccountDeletionRepository,
  AwaitingConfirmationIntent,
  CoreAccountDeletionGateway,
  CoreAccountDeletionStatus,
  CoreReceiptIntent,
  LocalRecoveryIntent,
} from "@/server/account-deletion/types";
import type { ActiveSession } from "@/server/auth/types";

const now = new Date("2026-09-20T12:00:00.000Z");
const coreReceipt = `adr_${"r".repeat(43)}`;
const coreStatus: CoreAccountDeletionStatus = {
  receipt: coreReceipt,
  status: "processing",
  partial: true,
  requestedAt: "2026-09-20T12:00:01.000Z",
  updatedAt: "2026-09-20T12:00:02.000Z",
  completedAt: null,
  receiptExpiresAt: "2026-10-20T12:00:01.000Z",
};
const session: ActiveSession = {
  id: "11111111-1111-4111-8111-111111111111",
  subject: "subject-only-from-session",
  keycloakSid: "upstream-session",
  createdAt: new Date("2026-09-20T10:00:00.000Z"),
  lastSeenAt: now,
  idleExpiresAt: new Date("2026-09-20T12:30:00.000Z"),
  absoluteExpiresAt: new Date("2026-09-20T18:00:00.000Z"),
};

function acceptedStatus(status: CoreAccountDeletionStatus) {
  return status.status === "completed"
    ? {
        status: "completed" as const,
        partial: false as const,
        completedAt: new Date(status.completedAt),
      }
    : {
        status: status.status,
        partial: status.partial,
        completedAt: null,
      };
}

class MemoryDeletionRepository implements AccountDeletionRepository {
  intent?: AccountDeletionIntent;

  async saveReauthentication(input: AwaitingConfirmationIntent) {
    if (
      this.intent?.stage === "awaiting_confirmation" &&
      this.intent.subjectDigest.equals(input.subjectDigest)
    ) {
      const refreshed: AwaitingConfirmationIntent = {
        ...input,
        id: this.intent.id,
        createdAt: this.intent.createdAt,
        confirmedAt: null,
      };
      this.intent = refreshed;
      return refreshed;
    }
    this.intent = input;
    return input;
  }

  async findAwaitingByProof(proofHash: Buffer, sessionId: string, at: Date) {
    if (
      this.intent?.stage !== "awaiting_confirmation" ||
      !this.intent.proofHash.equals(proofHash) ||
      this.intent.sessionId !== sessionId ||
      this.intent.freshUntil <= at
    ) return null;
    return this.intent;
  }

  async confirm(awaiting: AwaitingConfirmationIntent, at: Date) {
    if (
      this.intent?.stage !== "awaiting_confirmation" ||
      this.intent.id !== awaiting.id ||
      !this.intent.proofHash.equals(awaiting.proofHash) ||
      this.intent.sessionId !== awaiting.sessionId ||
      !this.intent.localReceiptHash.equals(awaiting.localReceiptHash) ||
      this.intent.freshUntil <= at
    ) return null;
    this.intent = { ...this.intent, confirmedAt: this.intent.confirmedAt ?? at };
    return this.intent;
  }

  async withdrawConfirmation(awaiting: AwaitingConfirmationIntent) {
    if (
      this.intent?.stage === "awaiting_confirmation" &&
      this.intent.id === awaiting.id &&
      this.intent.proofHash.equals(awaiting.proofHash)
    ) this.intent = { ...this.intent, confirmedAt: null };
  }

  async findByReceipt(receiptHash: Buffer, at: Date) {
    if (!this.intent) return null;
    if (
      (this.intent.stage === "awaiting_confirmation" || this.intent.stage === "local_recovery") &&
      this.intent.localReceiptHash.equals(receiptHash) &&
      this.intent.freshUntil > at
    ) return this.intent;
    if (
      this.intent.stage !== "awaiting_confirmation" &&
      this.intent.coreReceiptHash.equals(receiptHash) &&
      this.intent.receiptExpiresAt > at
    ) return this.intent;
    return null;
  }

  async acceptCore(
    awaiting: AwaitingConfirmationIntent,
    status: CoreAccountDeletionStatus,
    coreReceiptHash: Buffer,
    encryptedCoreReceipt: string,
  ) {
    if (
      this.intent?.stage !== "awaiting_confirmation" ||
      this.intent.id !== awaiting.id ||
      !this.intent.proofHash.equals(awaiting.proofHash) ||
      this.intent.confirmedAt === null
    ) return null;
    const accepted: LocalRecoveryIntent = {
      id: awaiting.id,
      stage: "local_recovery",
      localReceiptHash: awaiting.localReceiptHash,
      coreReceiptHash,
      encryptedCoreReceipt,
      ...acceptedStatus(status),
      requestedAt: new Date(status.requestedAt),
      receiptExpiresAt: new Date(status.receiptExpiresAt),
      freshUntil: awaiting.freshUntil,
      createdAt: awaiting.createdAt,
      updatedAt: new Date(status.updatedAt),
    };
    this.intent = accepted;
    return accepted;
  }

  async refreshLocalRecovery(
    local: LocalRecoveryIntent,
    status: CoreAccountDeletionStatus,
    encryptedCoreReceipt: string,
  ) {
    if (this.intent?.stage !== "local_recovery" || this.intent.id !== local.id) return null;
    const refreshed: LocalRecoveryIntent = {
      ...local,
      ...acceptedStatus(status),
      encryptedCoreReceipt,
      requestedAt: new Date(status.requestedAt),
      receiptExpiresAt: new Date(status.receiptExpiresAt),
      updatedAt: new Date(status.updatedAt),
    };
    this.intent = refreshed;
    return refreshed;
  }

  async recordCoreReceiptStatus(
    accepted: AcceptedAccountDeletionIntent,
    status: CoreAccountDeletionStatus,
  ) {
    if (this.intent?.stage === "awaiting_confirmation" || this.intent?.id !== accepted.id) {
      return null;
    }
    const recorded: CoreReceiptIntent = {
      id: accepted.id,
      stage: "core_receipt",
      coreReceiptHash: accepted.coreReceiptHash,
      ...acceptedStatus(status),
      requestedAt: new Date(status.requestedAt),
      receiptExpiresAt: new Date(status.receiptExpiresAt),
      freshUntil: accepted.freshUntil,
      createdAt: accepted.createdAt,
      updatedAt: new Date(status.updatedAt),
    };
    this.intent = recorded;
    return recorded;
  }
}

function fixture(
  overrides: Partial<CoreAccountDeletionGateway> = {},
  revokeSubjectSessionsBySessionId = vi.fn().mockResolvedValue(2),
  forget = vi.fn<(subject: string) => Promise<void>>().mockResolvedValue(undefined),
) {
  const repository = new MemoryDeletionRepository();
  const core: CoreAccountDeletionGateway = {
    initiate: vi.fn().mockResolvedValue(coreStatus),
    status: vi.fn().mockResolvedValue(coreStatus),
    retry: vi.fn().mockResolvedValue(coreStatus),
    ...overrides,
  };
  const orchestrator = new AccountDeletionOrchestrator(
    repository,
    core,
    { revokeSubjectSessionsBySessionId },
    new AesGcmSecretCipher(Buffer.alloc(32, 8)),
    Buffer.alloc(32, 9),
    () => now,
    { forget },
  );
  return { repository, core, revokeSubjectSessionsBySessionId, forget, orchestrator };
}

/** A bearer the session has just refreshed: it outlives any recovery window. */
const bearerExpiresAt = new Date("2026-09-20T12:10:00.000Z");

/** The session's Sudo mode proof as the vault hands it out: opaque sky-account material and its deadline. */
const sudoProof = {
  sudoToken: "sudo-header.sudo-claims.sudo-signature",
  expiresAt: new Date("2026-09-20T12:04:00.000Z"),
};

async function reauthenticate(orchestrator: AccountDeletionOrchestrator) {
  return orchestrator.createReauthenticatedIntent({
    session,
    accessToken: "fresh-server-only-user-access-token",
    accessTokenExpiresAt: bearerExpiresAt,
    sudo: sudoProof,
  });
}

describe("account deletion orchestration", () => {
  it("bounds the proof and encrypted-token deadline by the sudo proof's own expiry", async () => {
    const { orchestrator, repository } = fixture();
    const result = await reauthenticate(orchestrator);

    // Five seconds of margin, the same the Sudo mode vault keeps before handing a proof out.
    expect(result.freshUntil).toEqual(new Date("2026-09-20T12:03:55.000Z"));
    expect(repository.intent).toMatchObject({
      stage: "awaiting_confirmation",
      freshUntil: new Date("2026-09-20T12:03:55.000Z"),
      encryptedIdentityTokens: expect.any(String),
    });
    expect(repository.intent?.stage === "awaiting_confirmation"
      ? repository.intent.encryptedIdentityTokens
      : "").not.toContain("sudo-signature");

    // Never longer than the five-minute window, whatever deadline the proof claims.
    await expect(orchestrator.createReauthenticatedIntent({
      session,
      accessToken: "access-token",
      accessTokenExpiresAt: bearerExpiresAt,
      sudo: { ...sudoProof, expiresAt: new Date("2026-09-20T12:15:00.000Z") },
    })).resolves.toMatchObject({ freshUntil: new Date("2026-09-20T12:05:00.000Z") });

    await expect(orchestrator.createReauthenticatedIntent({
      session,
      accessToken: "access-token",
      accessTokenExpiresAt: bearerExpiresAt,
      sudo: { ...sudoProof, expiresAt: new Date("2026-09-20T12:00:05.000Z") },
    })).rejects.toBeInstanceOf(AccountDeletionProofError);
    await expect(orchestrator.createReauthenticatedIntent({
      session,
      accessToken: "access-token",
      accessTokenExpiresAt: bearerExpiresAt,
      sudo: { ...sudoProof, expiresAt: new Date(Number.NaN) },
    })).rejects.toBeInstanceOf(AccountDeletionProofError);
  });

  it("never lets the recovery window outlive the sealed bearer", async () => {
    const { orchestrator, repository } = fixture();
    const sealed = (accessTokenExpiresAt: Date) => orchestrator.createReauthenticatedIntent({
      session,
      accessToken: "access-token",
      accessTokenExpiresAt,
      sudo: sudoProof,
    });

    // Thirty seconds of margin before the bearer's own expiry, more than any
    // clock skew between Account Center and core: a replay core answers
    // before it introspects the sudo proof still needs a bearer it accepts.
    await expect(sealed(new Date("2026-09-20T12:03:00.000Z")))
      .resolves.toMatchObject({ freshUntil: new Date("2026-09-20T12:02:30.000Z") });
    expect(repository.intent?.freshUntil).toEqual(new Date("2026-09-20T12:02:30.000Z"));
    // A bearer that outlives the sudo proof leaves the proof's own bound.
    await expect(sealed(new Date("2026-09-20T12:04:30.000Z")))
      .resolves.toMatchObject({ freshUntil: new Date("2026-09-20T12:03:55.000Z") });

    for (const lapsing of [
      new Date("2026-09-20T12:00:30.000Z"),
      new Date("2026-09-20T11:59:00.000Z"),
      new Date(Number.NaN),
    ]) {
      await expect(sealed(lapsing)).rejects.toBeInstanceOf(AccountDeletionProofError);
    }
  });

  it("never prepares an intent without both the bearer and the sudo proof", async () => {
    const { orchestrator, repository } = fixture();
    for (const input of [
      { session, accessToken: "access-token", accessTokenExpiresAt: bearerExpiresAt, sudo: { ...sudoProof, sudoToken: "" } },
      { session, accessToken: "", accessTokenExpiresAt: bearerExpiresAt, sudo: sudoProof },
    ]) {
      await expect(orchestrator.createReauthenticatedIntent(input))
        .rejects.toBeInstanceOf(AccountDeletionProofError);
    }
    expect(repository.intent).toBeUndefined();
  });

  // A7d: `prepare` hands the browser the local receipt before the typed
  // confirmation, because a lost submit answer must stay recoverable. The
  // receipt alone must therefore never start a deletion: status recovers
  // only an intent whose confirmation submit recorded before it called core.
  it("never sends an intent to core from status before the typed confirmation", async () => {
    const { orchestrator, core, repository, revokeSubjectSessionsBySessionId } = fixture();
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.status(fresh.localReceipt))
      .rejects.toBeInstanceOf(AccountDeletionUnconfirmedError);
    expect(core.initiate).not.toHaveBeenCalled();
    expect(revokeSubjectSessionsBySessionId).not.toHaveBeenCalled();
    expect(repository.intent).toMatchObject({ stage: "awaiting_confirmation", confirmedAt: null });
  });

  it("records the typed confirmation durably before core is called", async () => {
    const seenAtCall: unknown[] = [];
    const built = fixture({
      initiate: vi.fn(async () => {
        seenAtCall.push(built.repository.intent);
        return coreStatus;
      }),
    });
    const fresh = await reauthenticate(built.orchestrator);
    expect(built.repository.intent).toMatchObject({ confirmedAt: null });

    await built.orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });
    expect(seenAtCall).toEqual([
      expect.objectContaining({ stage: "awaiting_confirmation", confirmedAt: now }),
    ]);
  });

  it("tells a confirmation text that does not match from a lapsed proof, and calls core with neither", async () => {
    const { orchestrator, core } = fixture();
    const fresh = await reauthenticate(orchestrator);
    const submit = (confirmation: string, proofReference = fresh.proofReference) => orchestrator.submit({
      session,
      proofReference,
      localReceipt: fresh.localReceipt,
      confirmation,
    });

    await expect(submit("hesabımı sil")).rejects.toBeInstanceOf(AccountDeletionConfirmationMismatchError);
    await expect(submit("HESABIMI SİL", "x".repeat(43))).rejects.toBeInstanceOf(AccountDeletionProofError);
    expect(core.initiate).not.toHaveBeenCalled();
  });

  it("calls core with nothing when the confirmation cannot be recorded", async () => {
    const { orchestrator, core, repository } = fixture();
    const fresh = await reauthenticate(orchestrator);
    const submit = () => orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });

    repository.confirm = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(submit()).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    // The intent changed underneath (a newer proof, or the window closed).
    repository.confirm = vi.fn().mockResolvedValue(null);
    await expect(submit()).rejects.toBeInstanceOf(AccountDeletionProofError);
    expect(core.initiate).not.toHaveBeenCalled();
  });

  // A refusal is certain and the person is told nothing changed, so the
  // refused confirmation must not stay replayable through status.
  it("withdraws the confirmation of a submit core refused", async () => {
    const initiate = vi.fn().mockRejectedValue(new CoreAccountDeletionUnauthorizedError());
    const { orchestrator, repository } = fixture({ initiate });
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionSudoRejectedError);
    expect(repository.intent).toMatchObject({ stage: "awaiting_confirmation", confirmedAt: null });
    await expect(orchestrator.status(fresh.localReceipt))
      .rejects.toBeInstanceOf(AccountDeletionUnconfirmedError);
    expect(initiate).toHaveBeenCalledTimes(1);
  });

  // New credentials are a new confirmation: a confirmation belongs to the
  // proof it was typed under, so re-authentication resets it.
  it("does not carry a confirmation over to re-sealed credentials", async () => {
    const initiate = vi.fn().mockRejectedValue(new Error("response lost"));
    const { orchestrator, repository } = fixture({ initiate });
    const first = await reauthenticate(orchestrator);
    await expect(orchestrator.submit({
      session,
      proofReference: first.proofReference,
      localReceipt: first.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    expect(repository.intent).toMatchObject({ confirmedAt: now });

    const resealed = await reauthenticate(orchestrator);
    expect(repository.intent).toMatchObject({ stage: "awaiting_confirmation", confirmedAt: null });
    await expect(orchestrator.status(resealed.localReceipt))
      .rejects.toBeInstanceOf(AccountDeletionUnconfirmedError);
    expect(initiate).toHaveBeenCalledTimes(1);
  });

  it("presents the sealed sudo proof, revokes every local session, and transitions to local recovery", async () => {
    const { orchestrator, core, repository, revokeSubjectSessionsBySessionId } = fixture();
    const fresh = await reauthenticate(orchestrator);
    const result = await orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });

    expect(core.initiate).toHaveBeenCalledWith({
      accessToken: "fresh-server-only-user-access-token",
      sudoToken: sudoProof.sudoToken,
      idempotencyKey: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
    expect(revokeSubjectSessionsBySessionId).toHaveBeenCalledWith(session.id);
    expect(repository.intent).toMatchObject({
      stage: "local_recovery",
      encryptedCoreReceipt: expect.any(String),
    });
    expect(repository.intent).not.toHaveProperty("encryptedIdentityTokens");
    expect(repository.intent).not.toHaveProperty("subjectDigest");
    expect(result).toMatchObject({ status: "processing", receipt: coreReceipt });
  });

  it("forgets the person's dismissed nudges once the deletion is confirmed, before core hears of it", async () => {
    const initiate = vi.fn().mockRejectedValue(new CoreAccountDeletionUnauthorizedError());
    const { orchestrator, forget } = fixture({ initiate });
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionSudoRejectedError);
    expect(forget).toHaveBeenCalledWith(session.subject);
    expect(forget.mock.invocationCallOrder[0]).toBeLessThan(initiate.mock.invocationCallOrder[0]!);
  });

  it("never lets a failure to forget the nudges stop the deletion, nor forgets them for a wrong confirmation", async () => {
    const forget = vi.fn<(subject: string) => Promise<void>>().mockRejectedValue(new Error("database down"));
    const { orchestrator, core } = fixture({}, undefined, forget);
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "hesabımı sil",
    })).rejects.toBeInstanceOf(AccountDeletionConfirmationMismatchError);
    expect(forget).not.toHaveBeenCalled();

    const result = await orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });
    expect(forget).toHaveBeenCalledTimes(1);
    expect(core.initiate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "processing", receipt: coreReceipt });
  });

  it("reports a sudo proof core refuses, without revoking or accepting anything", async () => {
    const initiate = vi.fn().mockRejectedValue(new CoreAccountDeletionUnauthorizedError());
    const { orchestrator, repository, revokeSubjectSessionsBySessionId } = fixture({ initiate });
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionSudoRejectedError);
    expect(revokeSubjectSessionsBySessionId).not.toHaveBeenCalled();
    expect(repository.intent).toMatchObject({ stage: "awaiting_confirmation" });
  });

  // Core answers a replay of a key it already accepted from the stored
  // request (core#94), so a refusal on the recovery replay means core would
  // not take the sealed credentials. Whether an earlier attempt was accepted
  // is unknown, and retrying the same credentials cannot find out: that is
  // not "nothing changed", and not "try again shortly" either.
  it("reports an unknown outcome when core refuses the sealed credentials on a recovery replay", async () => {
    const initiate = vi.fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockRejectedValue(new CoreAccountDeletionUnauthorizedError());
    const { orchestrator, repository, revokeSubjectSessionsBySessionId } = fixture({ initiate });
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    await expect(orchestrator.status(fresh.localReceipt))
      .rejects.toBeInstanceOf(AccountDeletionOutcomeUnknownError);
    expect(initiate.mock.calls[1]?.[0]).toEqual(initiate.mock.calls[0]?.[0]);
    expect(revokeSubjectSessionsBySessionId).not.toHaveBeenCalled();
    expect(repository.intent).toMatchObject({ stage: "awaiting_confirmation" });
  });

  it("keeps an unavailable intake retryable with the same sealed proof and idempotency key", async () => {
    const initiate = vi.fn()
      .mockRejectedValueOnce(new CoreAccountDeletionUnavailableError())
      .mockResolvedValue(coreStatus);
    const { orchestrator } = fixture({ initiate });
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    await expect(orchestrator.status(fresh.localReceipt)).resolves.toMatchObject({ status: "processing" });
    expect(initiate.mock.calls[1]?.[0]).toEqual(initiate.mock.calls[0]?.[0]);
    expect(initiate.mock.calls[1]?.[0]).toMatchObject({ sudoToken: sudoProof.sudoToken });
  });

  it("reuses one idempotency key after an uncertain response and recovers through the local receipt", async () => {
    const initiate = vi.fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValue(coreStatus);
    const { orchestrator } = fixture({ initiate });
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    await expect(orchestrator.status(fresh.localReceipt)).resolves.toMatchObject({
      status: "processing",
      receipt: coreReceipt,
    });
    expect(initiate.mock.calls[0]?.[0].idempotencyKey).toBe(
      initiate.mock.calls[1]?.[0].idempotencyKey,
    );
  });

  it("keeps pre-acceptance credentials recoverable when local session revocation fails", async () => {
    const revoke = vi.fn()
      .mockRejectedValueOnce(new Error("postgres unavailable"))
      .mockResolvedValue(2);
    const initiate = vi.fn().mockResolvedValue(coreStatus);
    const { orchestrator, repository } = fixture({ initiate }, revoke);
    const fresh = await reauthenticate(orchestrator);

    await expect(orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    expect(repository.intent).toMatchObject({
      stage: "awaiting_confirmation",
      encryptedIdentityTokens: expect.any(String),
    });
    await expect(orchestrator.status(fresh.localReceipt)).resolves.toMatchObject({
      status: "processing",
    });
    expect(initiate).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it("keeps one idempotency identity across repeated reauthentication with only the latest proof", async () => {
    const initiate = vi.fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValue(coreStatus);
    const { orchestrator } = fixture({ initiate });
    const first = await reauthenticate(orchestrator);
    await expect(orchestrator.submit({
      session,
      proofReference: first.proofReference,
      localReceipt: first.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionUnavailableError);
    const refreshed = await orchestrator.createReauthenticatedIntent({
      session,
      accessToken: "replacement-access-token",
      accessTokenExpiresAt: bearerExpiresAt,
      sudo: { sudoToken: "replacement.sudo.token", expiresAt: new Date("2026-09-20T12:04:30.000Z") },
    });

    await expect(orchestrator.submit({
      session,
      proofReference: first.proofReference,
      localReceipt: first.localReceipt,
      confirmation: "HESABIMI SİL",
    })).rejects.toBeInstanceOf(AccountDeletionProofError);
    await orchestrator.submit({
      session,
      proofReference: refreshed.proofReference,
      localReceipt: refreshed.localReceipt,
      confirmation: "HESABIMI SİL",
    });
    expect(initiate.mock.calls[0]?.[0].idempotencyKey).toBe(
      initiate.mock.calls[1]?.[0].idempotencyKey,
    );
    expect(initiate.mock.calls[1]?.[0]).toMatchObject({
      accessToken: "replacement-access-token",
      sudoToken: "replacement.sudo.token",
    });
  });

  it("rejects a stale proof, forged capabilities, another session, and non-exact confirmation", async () => {
    const { orchestrator, core } = fixture();
    await expect(orchestrator.createReauthenticatedIntent({
      session,
      accessToken: "fresh-token",
      accessTokenExpiresAt: bearerExpiresAt,
      sudo: { ...sudoProof, expiresAt: new Date("2026-09-20T11:59:00.000Z") },
    })).rejects.toThrow(/fresh/i);
    const fresh = await reauthenticate(orchestrator);
    const base = {
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    };
    await expect(orchestrator.submit({ ...base, proofReference: "x".repeat(43) })).rejects.toThrow(/proof/i);
    await expect(orchestrator.submit({ ...base, localReceipt: "x".repeat(43) })).rejects.toThrow(/proof/i);
    await expect(orchestrator.submit({
      ...base,
      session: { ...session, id: "99999999-9999-4999-8999-999999999999" },
    })).rejects.toThrow(/proof/i);
    await expect(orchestrator.submit({ ...base, confirmation: "hesabımı sil" })).rejects.toThrow(/confirmation/i);
    expect(core.initiate).not.toHaveBeenCalled();
  });

  it("confirms the Core receipt capability and removes local recovery material", async () => {
    const manual: CoreAccountDeletionStatus = {
      ...coreStatus,
      status: "manual_intervention",
      partial: true,
    };
    const { orchestrator, repository } = fixture({ status: vi.fn().mockResolvedValue(manual) });
    const fresh = await reauthenticate(orchestrator);
    await orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });

    await expect(orchestrator.status(coreReceipt)).resolves.toMatchObject({
      status: "manual_intervention",
      receipt: coreReceipt,
    });
    expect(repository.intent).toMatchObject({ stage: "core_receipt" });
    expect(repository.intent).not.toHaveProperty("localReceiptHash");
    expect(repository.intent).not.toHaveProperty("encryptedCoreReceipt");
    expect(JSON.stringify(await orchestrator.status(coreReceipt))).not.toContain(session.subject);
  });

  it("retries only manual-intervention requests with the Core receipt", async () => {
    const manual: CoreAccountDeletionStatus = {
      ...coreStatus,
      status: "manual_intervention",
      partial: true,
    };
    const pending: CoreAccountDeletionStatus = {
      ...coreStatus,
      status: "pending",
      partial: true,
    };
    const retry = vi.fn().mockResolvedValue(pending);
    const { orchestrator, core } = fixture({ initiate: vi.fn().mockResolvedValue(manual), retry });
    const fresh = await reauthenticate(orchestrator);
    await orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });

    await expect(orchestrator.retry(coreReceipt)).resolves.toMatchObject({ status: "pending" });
    expect(retry).toHaveBeenCalledWith(coreReceipt);
    await expect(orchestrator.retry(`adr_${"f".repeat(43)}`)).rejects.toThrow(/proof/i);
    expect(core.initiate).toHaveBeenCalledTimes(1);
  });

  // Read afresh from core with every status, never stored: true only while
  // core says so of the manual intervention the intent holds.
  it("says a request awaits an operator's manual step only as core says it now", async () => {
    const awaiting: CoreAccountDeletionStatus = {
      ...coreStatus,
      status: "manual_intervention",
      partial: true,
      awaitingManualStep: true,
    };
    const status = vi.fn()
      .mockResolvedValueOnce(awaiting)
      .mockResolvedValueOnce({ ...awaiting, awaitingManualStep: undefined, updatedAt: "2026-09-20T12:00:09.000Z" });
    const { orchestrator } = fixture({ initiate: vi.fn().mockResolvedValue({ ...awaiting }), status });
    const fresh = await reauthenticate(orchestrator);
    await orchestrator.submit({
      session,
      proofReference: fresh.proofReference,
      localReceipt: fresh.localReceipt,
      confirmation: "HESABIMI SİL",
    });

    await expect(orchestrator.status(coreReceipt)).resolves.toMatchObject({
      status: "manual_intervention",
      awaitingManualStep: true,
    });
    await expect(orchestrator.status(coreReceipt)).resolves.toMatchObject({
      status: "manual_intervention",
      awaitingManualStep: false,
    });
  });
});

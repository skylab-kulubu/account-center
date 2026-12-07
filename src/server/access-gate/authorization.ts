import "server-only";

import type { AccountAccessDecision, AccountAccessGate } from "@/server/access-gate/gate";
import { brandCrossBundleError } from "@/server/cross-bundle-error";
import { log } from "@/server/observability/log";

type SubjectSessionRevoker = {
  revokeSubject(subject: string): Promise<number>;
};

export class AccountAccessAuthorizer {
  constructor(
    private readonly gate: AccountAccessGate,
    private readonly sessions: SubjectSessionRevoker,
  ) {}

  /** Without a `requestId` the log line takes the request's own ID from the trace context. */
  async authorize(subject: string, requestId?: string): Promise<AccountAccessDecision> {
    const decision = await this.gate.decide(subject);
    if (decision === "blocked") {
      try {
        await this.sessions.revokeSubject(subject);
      } catch {
        this.log(requestId, "unavailable");
        return "unavailable";
      }
    }
    this.log(requestId, decision);
    return decision;
  }

  ready() {
    return this.gate.ready();
  }

  async requireActive(subject: string, requestId?: string) {
    const decision = await this.authorize(subject, requestId);
    if (decision === "blocked") throw new AccountAccessBlockedError();
    if (decision === "unavailable") throw new AccountAccessUnavailableError();
  }

  private log(requestId: string | undefined, decision: AccountAccessDecision) {
    log(decision === "active" ? "info" : "warn", "account_access_gate", {
      event: "account_access_gate",
      request_id: requestId,
      decision,
    });
  }
}

export class AccountAccessBlockedError extends Error {
  static {
    brandCrossBundleError(this, "AccountAccessBlockedError");
  }

  constructor() {
    super("Account access was denied.");
    this.name = "AccountAccessBlockedError";
  }
}

export class AccountAccessUnavailableError extends Error {
  static {
    brandCrossBundleError(this, "AccountAccessUnavailableError");
  }

  constructor() {
    super("Account access could not be verified.");
    this.name = "AccountAccessUnavailableError";
  }
}

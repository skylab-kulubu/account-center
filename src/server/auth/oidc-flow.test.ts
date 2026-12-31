import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AesGcmSecretCipher } from "@/server/auth/crypto";
import { accountRoutes } from "@/config/account-routes";
import { PRIMARY_EMAIL_NUDGES, primaryEmailNudgeIntentPath } from "@/lib/primary-email-nudge";
import { OIDC_TRANSACTION_TTL_SECONDS } from "@/server/auth/config";
import { InvalidOidcTransactionError, normalizeReturnTo, OidcFlowService } from "@/server/auth/oidc-flow";
import type { OidcCallbackContext } from "@/server/auth/oidc-flow";
import type {
  AuthorizationResult,
  BeginAuthorizationInput,
  ExchangeAuthorizationInput,
  OidcProtocol,
} from "@/server/auth/oidc-protocol";
import type { OidcTransactionRepository, SessionRepository } from "@/server/auth/repositories";
import { OidcTransactionStore } from "@/server/auth/oidc-transactions";
import { SessionManager, UpstreamSessionExpiredError } from "@/server/auth/sessions";
import type { NewSessionRecord, SessionUseResult, StoredOidcTransaction } from "@/server/auth/types";
import {
  AccountAccessAuthorizer,
  AccountAccessBlockedError,
  AccountAccessUnavailableError,
} from "@/server/access-gate/authorization";
import { logAuthEvent } from "@/server/auth/logging";

vi.mock("@/server/auth/logging", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/auth/logging")>(),
  logAuthEvent: vi.fn(),
}));

class MemoryTransactions implements OidcTransactionRepository {
  rows = new Map<string, StoredOidcTransaction & { consumed?: boolean }>();
  async insert(value: StoredOidcTransaction) {
    this.rows.set(value.stateHash.toString("hex"), value);
  }
  async consume(stateHash: Buffer, browserBindingHash: Buffer, now: Date) {
    const row = this.rows.get(stateHash.toString("hex"));
    if (!row || !row.browserBindingHash.equals(browserBindingHash) || row.consumed || row.expiresAt <= now) return null;
    row.consumed = true;
    return { id: row.id, payloadCiphertext: row.payloadCiphertext };
  }
}

class CapturingSessions implements SessionRepository {
  inserted?: NewSessionRecord;
  async insert(value: NewSessionRecord) { this.inserted = value; }
  async findByHandle() { return null; }
  async useHandle(): Promise<SessionUseResult | null> { return null; }
  async revokeOnExpiredPreviousHandle() { return false; }
  async revokeByHandle() { return false; }
  async revokeBySubject() { return 0; }
  async revokeSubjectBySessionId() { return 0; }
  async getTokenCiphertext() { return null; }
  async replaceTokenCiphertext() { return false; }
  async revokeById() { return false; }
  async deleteByIdReturningToken() { return null; }
}

class FakeProtocol implements OidcProtocol {
  proof?: BeginAuthorizationInput;
  exchanged?: ExchangeAuthorizationInput;
  rejectExchange = false;
  authorization: AuthorizationResult = {
    subject: "user-id",
    keycloakSid: "keycloak-session",
    authenticatedAt: new Date(),
    tokens: { accessToken: "access", idToken: "id", tokenType: "bearer" },
  };

  /** Keycloak's default PAR `request_uri` lifetime. */
  parExpiresIn = 60;

  async begin(input: BeginAuthorizationInput) {
    this.proof = input;
    return { authorizationUrl: new URL("https://e.yildizskylab.com/authorize?request_uri=urn%3Apar%3A1"), expiresIn: this.parExpiresIn };
  }

  async exchange(input: ExchangeAuthorizationInput): Promise<AuthorizationResult> {
    this.exchanged = input;
    if (
      this.rejectExchange ||
      input.nonce !== this.proof?.nonce ||
      input.codeVerifier !== this.proof.codeVerifier
    ) {
      throw new Error("nonce or PKCE validation failed");
    }
    return this.authorization;
  }

  async revokeRefreshToken() {}
  async refresh(): Promise<never> { throw new Error("not used"); }
}

function fixture(
  decision: "active" | "blocked" | "unavailable" = "active",
  lifetimes = { absoluteTtlSeconds: 3600, upstreamSessionMaxSeconds: 3600 },
  transactionClock: () => Date = () => new Date(),
) {
  const repository = new CapturingSessions();
  const protocol = new FakeProtocol();
  const cipher = new AesGcmSecretCipher(Buffer.alloc(32, 5));
  const transactions = new OidcTransactionStore(
    new MemoryTransactions(),
    cipher,
    OIDC_TRANSACTION_TTL_SECONDS,
    transactionClock,
  );
  const sessions = new SessionManager(
    repository,
    cipher,
    Buffer.alloc(32, 6),
    { ...lifetimes, idleTtlSeconds: 600, rotationSeconds: 60, previousHandleGraceSeconds: 30 },
  );
  const accountAccess = new AccountAccessAuthorizer(
    { decide: async () => decision, ready: async () => true },
    sessions,
  );
  return {
    flow: new OidcFlowService(protocol, transactions, sessions, accountAccess, { ytuIdpAlias: "OBS" }),
    protocol,
    repository,
  };
}

describe("normalizeReturnTo", () => {
  it("accepts every account page a login or a Sudo mode re-authentication may return to, and nothing else", () => {
    for (const { href } of accountRoutes) {
      expect(normalizeReturnTo(href)).toBe(href);
    }
    expect(normalizeReturnTo("/email")).toBe("/email");
    expect(normalizeReturnTo("/email?x=1#y")).toBe("/email");
    for (const rejected of ["/admin", "/emails", "https://attacker.invalid/email", "//attacker.invalid/email", "", null, undefined]) {
      expect(normalizeReturnTo(rejected)).toBe("/");
    }
  });

  it("keeps the e-mail page's nudge intent, so a signed-out click on a nudge link opens its flow after login", () => {
    for (const nudge of PRIMARY_EMAIL_NUDGES) {
      expect(normalizeReturnTo(primaryEmailNudgeIntentPath(nudge))).toBe(`/email?intent=${nudge}`);
    }
    expect(normalizeReturnTo("/email?intent=add-personal#y")).toBe("/email?intent=add-personal");
    expect(normalizeReturnTo("/email?x=1&intent=add-personal&y=2")).toBe("/email?intent=add-personal");
  });

  it("keeps the preference row a mail's link names, in canonical form, and nothing else", () => {
    const path = "/communication-preferences?kanal=email&kategori=team%3Aabc-1%3Ahaber";
    expect(normalizeReturnTo(path)).toBe(path);
    expect(normalizeReturnTo("/communication-preferences?kategori=team:abc-1:haber&t=x")).toBe(
      "/communication-preferences?kategori=team%3Aabc-1%3Ahaber",
    );
    expect(normalizeReturnTo("/communication-preferences?kanal=push&kategori=all")).toBe("/communication-preferences?kategori=all");
    expect(normalizeReturnTo("/communication-preferences?kategori=team%3A..%3Aduyuru")).toBe("/communication-preferences");
  });

  it("drops every query it does not know: other parameters, other values, other pages, repeated intents", () => {
    for (const [value, expected] of [
      ["/email?intent=unknown", "/email"],
      ["/email?intent=", "/email"],
      ["/email?intent=ADD-PERSONAL", "/email"],
      ["/email?intent=add-personal%0d%0aLocation:%20https://attacker.invalid", "/email"],
      ["/email?intent=add-personal&intent=make-personal-primary", "/email"],
      ["/email?intent[]=add-personal", "/email"],
      ["/email?returnTo=https://attacker.invalid", "/email"],
      ["/security?intent=add-personal", "/security"],
      ["/?intent=add-personal", "/"],
    ] as const) {
      expect(normalizeReturnTo(value)).toBe(expected);
    }
  });

  it("still sends every external or malformed target home, with or without a known intent", () => {
    for (const rejected of [
      "https://attacker.invalid/email?intent=add-personal",
      "//attacker.invalid/email?intent=add-personal",
      "/\\attacker.invalid/email?intent=add-personal",
      "\\\\attacker.invalid/email?intent=add-personal",
      "javascript:alert(1)//email?intent=add-personal",
      "/%2F%2Fattacker.invalid/email?intent=add-personal",
      "/%5Cattacker.invalid/email?intent=add-personal",
      "/email%3Fintent%3Dadd-personal",
      "/emails?intent=add-personal",
    ]) {
      expect(normalizeReturnTo(rejected)).toBe("/");
    }
  });
});

describe("OidcFlowService", () => {
  it("returns to the organizers' e-mail switch after login, without unrelated query parameters", async () => {
    const { flow, protocol } = fixture();
    const started = await flow.begin("/communication-preferences?kategori=event:messages&kanal=email&next=https://example.invalid");
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback");
    callback.searchParams.set("code", "authorization-code");
    callback.searchParams.set("state", protocol.proof!.state);
    const result = await flow.callback(callback, started.browserBinding);
    expect(result.returnTo).toBe("/communication-preferences?kanal=email&kategori=event%3Amessages");
  });

  it("binds state, nonce and PKCE to a one-time server transaction", async () => {
    const { flow, protocol, repository } = fixture();
    const started = await flow.begin("/security");
    expect(protocol.proof?.state).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(protocol.proof?.nonce).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(protocol.proof?.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43,}$/);

    const callback = new URL("https://my.yildizskylab.com/api/auth/callback");
    callback.searchParams.set("code", "authorization-code");
    callback.searchParams.set("state", protocol.proof!.state);
    await expect(flow.callback(callback, "x".repeat(43))).rejects.toBeInstanceOf(InvalidOidcTransactionError);
    const result = await flow.callback(callback, started.browserBinding);

    expect(protocol.exchanged).toMatchObject(protocol.proof!);
    expect(repository.inserted?.subject).toBe("user-id");
    expect(result.returnTo).toBe("/security");
    await expect(flow.callback(callback, started.browserBinding)).rejects.toBeInstanceOf(InvalidOidcTransactionError);
  });

  it("keeps the login transaction past the PAR request_uri lifetime, for its own lifetime only", async () => {
    // A login spends minutes at Keycloak (password then TOTP, a passkey, Microsoft with MFA);
    // the request_uri only has to reach the authorization endpoint, which the redirect does at once.
    const startedAt = Date.now();
    let current = new Date(startedAt);
    const { flow, protocol, repository } = fixture("active", undefined, () => current);
    const started = await flow.begin("/security");
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    callback.searchParams.set("state", protocol.proof!.state);

    current = new Date(startedAt + (OIDC_TRANSACTION_TTL_SECONDS - 1) * 1_000);
    await expect(flow.callback(callback, started.browserBinding)).resolves.toMatchObject({ returnTo: "/security" });
    expect(repository.inserted?.subject).toBe("user-id");

    const late = await flow.begin("/");
    const lateCallback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    lateCallback.searchParams.set("state", protocol.proof!.state);
    current = new Date(current.getTime() + OIDC_TRANSACTION_TTL_SECONDS * 1_000);
    await expect(flow.callback(lateCallback, late.browserBinding)).rejects.toBeInstanceOf(InvalidOidcTransactionError);
  });

  it("tells the caller which flow a callback belonged to, even when it then fails, and nothing when no transaction is found", async () => {
    const { flow, protocol } = fixture();
    const started = await flow.begin("/");
    protocol.rejectExchange = true;
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    callback.searchParams.set("state", protocol.proof!.state);

    const context: OidcCallbackContext = {};
    await expect(flow.callback(callback, started.browserBinding, undefined, "request-id", context)).rejects.toThrow(/nonce or PKCE/);
    expect(context).toEqual({ purpose: "login" });

    const used: OidcCallbackContext = {};
    await expect(flow.callback(callback, started.browserBinding, undefined, "request-id", used))
      .rejects.toBeInstanceOf(InvalidOidcTransactionError);
    expect(used).toEqual({});
  });

  it("checks account access under the callback's request ID", async () => {
    const { flow, protocol } = fixture();
    const requireActive = vi.spyOn(AccountAccessAuthorizer.prototype, "requireActive");
    const started = await flow.begin("/security");
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback");
    callback.searchParams.set("code", "authorization-code");
    callback.searchParams.set("state", protocol.proof!.state);

    await flow.callback(callback, started.browserBinding, undefined, "callback-request");

    expect(requireActive).toHaveBeenCalledWith("user-id", "callback-request");
    requireActive.mockRestore();
  });

  it("rejects unknown state before code exchange", async () => {
    const { flow, protocol } = fixture();
    const started = await flow.begin("/");
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x&state=invalid-state-that-is-long-enough-1234567890");
    await expect(flow.callback(callback, started.browserBinding)).rejects.toBeInstanceOf(InvalidOidcTransactionError);
    expect(protocol.exchanged).toBeUndefined();
  });

  it("does not create a session when nonce or PKCE validation fails", async () => {
    const { flow, protocol, repository } = fixture();
    const started = await flow.begin("/");
    protocol.rejectExchange = true;
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    callback.searchParams.set("state", protocol.proof!.state);
    await expect(flow.callback(callback, started.browserBinding)).rejects.toThrow(/nonce or PKCE/);
    expect(repository.inserted).toBeUndefined();
  });

  it.each([
    ["blocked", AccountAccessBlockedError],
    ["unavailable", AccountAccessUnavailableError],
  ] as const)("does not create a session when verified access is %s", async (decision, errorType) => {
    const { flow, protocol, repository } = fixture(decision);
    const started = await flow.begin("/");
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    callback.searchParams.set("state", protocol.proof!.state);

    await expect(flow.callback(callback, started.browserBinding)).rejects.toBeInstanceOf(errorType);
    expect(repository.inserted).toBeUndefined();
  });

  it("still refuses a plain login whose auth_time is older than the upstream session max", async () => {
    const { flow, protocol, repository } = fixture();
    const started = await flow.begin("/");
    const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    callback.searchParams.set("state", protocol.proof!.state);
    protocol.authorization = {
      ...protocol.authorization,
      authenticatedAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1_000),
    };

    await expect(flow.callback(callback, started.browserBinding)).rejects.toBeInstanceOf(UpstreamSessionExpiredError);
    expect(repository.inserted).toBeUndefined();
  });

  describe("with Keycloak's session claims", () => {
    const eightHours = { absoluteTtlSeconds: 8 * 60 * 60, upstreamSessionMaxSeconds: 8 * 60 * 60 };

    async function login(
      authorization: Partial<AuthorizationResult>,
      options: { requestId?: string } = {},
    ) {
      const current = fixture("active", eightHours);
      current.protocol.authorization = { ...current.protocol.authorization, ...authorization };
      const started = await current.flow.begin("/");
      const callback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
      callback.searchParams.set("state", current.protocol.proof!.state);
      return {
        ...current,
        result: current.flow.callback(callback, started.browserBinding, undefined, options.requestId),
      };
    }

    // Every cap is compared exactly, so every Date.now() inside the flow must agree.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-20T12:00:00.250Z") });
      vi.mocked(logAuthEvent).mockClear();
    });
    afterEach(() => vi.useRealTimers());

    it("keeps the cap at auth_time + the upstream max when the ID token has no session claims", async () => {
      const { result, repository } = await login({ authenticatedAt: new Date("2026-09-20T11:30:00Z") });

      await expect(result).resolves.not.toHaveProperty("embeddedApp");
      expect(repository.inserted?.absoluteExpiresAt).toEqual(new Date("2026-09-20T19:30:00Z"));
      expect(logAuthEvent).not.toHaveBeenCalled();
    });

    it("opens a remember-me session logged in 20 days ago with the 8-hour local cap", async () => {
      const { result, repository } = await login({
        authenticatedAt: new Date("2026-08-31T12:00:00Z"),
        upstreamSessionStartedAt: new Date("2026-08-31T12:00:00Z"),
        upstreamSessionExpiresAt: new Date("2026-09-30T12:00:00Z"),
      });

      await expect(result).resolves.toMatchObject({ returnTo: "/" });
      expect(repository.inserted?.absoluteExpiresAt).toEqual(new Date("2026-09-20T20:00:00.250Z"));
      expect(logAuthEvent).not.toHaveBeenCalled();
    });

    it("prefers Keycloak's session end over the start-based estimate", async () => {
      const { result, repository } = await login({
        authenticatedAt: new Date("2026-08-31T12:00:00Z"),
        upstreamSessionStartedAt: new Date("2026-09-20T11:59:57Z"),
        upstreamSessionExpiresAt: new Date("2026-09-20T12:30:00Z"),
      });

      await result;
      expect(repository.inserted?.absoluteExpiresAt).toEqual(new Date("2026-09-20T12:30:00Z"));
    });

    it("refuses a login whose Keycloak session has already ended", async () => {
      // auth_time + 8 h would still be open; Keycloak's own end is what counts.
      const { result, repository } = await login({
        authenticatedAt: new Date("2026-09-20T11:00:00Z"),
        upstreamSessionExpiresAt: new Date("2026-09-20T11:59:59Z"),
      });

      await expect(result).rejects.toBeInstanceOf(UpstreamSessionExpiredError);
      expect(repository.inserted).toBeUndefined();
    });

    it("opens a Web handoff session from an app login older than the upstream max at the Keycloak session start", async () => {
      const { result, repository } = await login({
        authenticatedAt: new Date("2026-08-31T12:00:00Z"),
        upstreamSessionStartedAt: new Date("2026-09-20T11:59:57Z"),
      });

      await expect(result).resolves.toMatchObject({ returnTo: "/" });
      expect(repository.inserted?.absoluteExpiresAt).toEqual(new Date("2026-09-20T19:59:57Z"));
    });

    it("falls back to auth_time and logs once, without values, when a session claim was malformed", async () => {
      const { result, repository } = await login({
        authenticatedAt: new Date("2026-09-20T11:30:00Z"),
        sessionClaimIgnored: true,
      }, { requestId: "callback-request" });

      await result;
      expect(repository.inserted?.absoluteExpiresAt).toEqual(new Date("2026-09-20T19:30:00Z"));
      expect(logAuthEvent).toHaveBeenCalledTimes(1);
      expect(logAuthEvent).toHaveBeenCalledWith({
        event: "oidc_session_claims",
        requestId: "callback-request",
        outcome: "failure",
        reason: "session_claim_ignored",
      });
    });

    it("still logs the malformed claim when the fallback cap refuses the login", async () => {
      const { result } = await login({
        authenticatedAt: new Date("2026-08-31T12:00:00Z"),
        sessionClaimIgnored: true,
      }, { requestId: "callback-request" });

      await expect(result).rejects.toBeInstanceOf(UpstreamSessionExpiredError);
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({ reason: "session_claim_ignored" }));
    });
  });

  it("tells the callback which sessions the ID token marks as embedded in SkyApp", async () => {
    const embedded = fixture();
    const embeddedStarted = await embedded.flow.begin("/");
    const embeddedCallback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    embeddedCallback.searchParams.set("state", embedded.protocol.proof!.state);
    embedded.protocol.authorization = { ...embedded.protocol.authorization, embeddedApp: "skyapp" };
    await expect(embedded.flow.callback(embeddedCallback, embeddedStarted.browserBinding))
      .resolves.toMatchObject({ embeddedApp: "skyapp" });

    const plain = fixture();
    const plainStarted = await plain.flow.begin("/");
    const plainCallback = new URL("https://my.yildizskylab.com/api/auth/callback?code=x");
    plainCallback.searchParams.set("state", plain.protocol.proof!.state);
    const result = await plain.flow.callback(plainCallback, plainStarted.browserBinding);
    expect(result).not.toHaveProperty("embeddedApp");
  });
});

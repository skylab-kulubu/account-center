// @vitest-environment node

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import identityFixture from "../../../tests/fixtures/sky-account-v1-identity.json";
import problemsFixture from "../../../tests/fixtures/sky-account-v1-problems.json";
import { POST as requestChange } from "@/app/api/account/email/change-request/route";
import { POST as confirm } from "@/app/api/account/email/confirm/route";
import { GET as pendingChange } from "@/app/api/account/email/pending/route";
import { DELETE as removePersonal } from "@/app/api/account/email/personal/route";
import { POST as selectPrimary } from "@/app/api/account/email/primary/route";
import { POST as dismissNudge } from "@/app/api/account/email/nudge/dismiss/route";
import { GET as nudgeRead } from "@/app/api/account/email/nudge/route";
import { GET as deliveryRead } from "@/app/api/account/email/delivery/route";
import { GET as email } from "@/app/api/account/email/route";
import { SESSION_COOKIE } from "@/server/auth/http";
import { logAuthEvent } from "@/server/auth/logging";
import { SudoRequiredError } from "@/server/auth/sudo";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";
import { SkyNotifyInboxError } from "@/server/skynotify/inbox-client";
import {
  parseSkyAccountProblem,
  SkyAccountContractError,
  SkyAccountUnavailableError,
} from "@/server/sky-account/problem";

const routeMocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  authenticateMutation: vi.fn(),
  csrfToken: vi.fn(),
  revokeSession: vi.fn(),
  accessToken: vi.fn(),
  identity: vi.fn(),
  requestEmailChange: vi.fn(),
  confirmEmail: vi.fn(),
  pendingEmailChange: vi.fn(),
  setPrimaryEmail: vi.fn(),
  removePersonalEmail: vi.fn(),
  requireFreshSudo: vi.fn(),
  clearSudo: vi.fn(),
  consumeKey: vi.fn(),
  listDismissals: vi.fn(),
  dismiss: vi.fn(),
  undeliverableAddresses: vi.fn(),
  skynotify: true,
  config: { appUrl: new URL("https://my.yildizskylab.com") },
}));

vi.mock("@/server/auth/logging", () => ({
  logAuthEvent: vi.fn(),
  requestCorrelationId: () => "request-id",
}));

vi.mock("@/server/auth/services", () => ({
  getAuthServices: () => ({
    config: routeMocks.config,
    sessionAccess: {
      authenticate: routeMocks.authenticate,
      authenticateMutation: routeMocks.authenticateMutation,
    },
    sessions: { csrfToken: routeMocks.csrfToken, revokeSession: routeMocks.revokeSession },
    account: { accessToken: routeMocks.accessToken },
    skyAccount: {
      identity: routeMocks.identity,
      requestEmailChange: routeMocks.requestEmailChange,
      confirmEmail: routeMocks.confirmEmail,
      pendingEmailChange: routeMocks.pendingEmailChange,
      setPrimaryEmail: routeMocks.setPrimaryEmail,
      removePersonalEmail: routeMocks.removePersonalEmail,
    },
    sudo: { requireFreshSudo: routeMocks.requireFreshSudo, clearSudo: routeMocks.clearSudo },
    anonymousRateLimit: { consumeKey: routeMocks.consumeKey },
    noticeDismissals: { list: routeMocks.listDismissals, dismiss: routeMocks.dismiss },
    skynotifyEmailDelivery: routeMocks.skynotify ? { undeliverableAddresses: routeMocks.undeliverableAddresses } : null,
  }),
}));

const activeSession = {
  id: "11111111-1111-4111-8111-111111111111",
  subject: "authenticated-subject",
  keycloakSid: "sid",
  createdAt: new Date("2026-09-21T12:00:00Z"),
  lastSeenAt: new Date("2026-09-21T13:00:00Z"),
  idleExpiresAt: new Date("2026-09-21T13:30:00Z"),
  absoluteExpiresAt: new Date("2026-09-21T20:00:00Z"),
};
const origin = "https://my.yildizskylab.com";
const sudoToken = "eyJhbGciOiJIUzUxMiJ9.eyJ0eXAiOiJza3ktc3VkbyJ9.signature-fixture";
const proof = { method: "password", sudoToken, expiresAt: new Date("2026-09-21T13:15:18Z") };
const bearer = { accessToken: "server-held-user-token" };
const expiresAt = "2026-09-21T13:45:18.000Z";
/** The BFF's clock while the answers are built: four minutes before the code dies. */
const serverNow = new Date("2026-09-21T13:41:18Z");

function problem(code: keyof typeof problemsFixture, overrides: Record<string, unknown> = {}) {
  const body = { ...problemsFixture[code], ...overrides };
  const mapped = parseSkyAccountProblem(body, body.status, null);
  if (!mapped) throw new Error(`fixture ${code} did not parse`);
  return mapped;
}

type RequestOptions = {
  method?: "GET" | "POST" | "DELETE";
  origin?: string | null;
  csrf?: string | null;
  contentType?: string | null;
};

function request(path: string, body?: unknown, options: RequestOptions = {}) {
  const headers = new Headers();
  headers.set("cookie", `${SESSION_COOKIE}=${"h".repeat(43)}`);
  if (options.origin !== null) {
    headers.set("origin", options.origin ?? origin);
    headers.set("sec-fetch-site", "same-origin");
  }
  if (options.csrf !== null) headers.set("x-csrf-token", options.csrf ?? "session-bound-csrf");
  if (body !== undefined && options.contentType !== null) headers.set("content-type", options.contentType ?? "application/json");
  return new NextRequest(`${origin}${path}`, {
    method: options.method ?? "POST",
    headers,
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
}

function read() {
  return email(request("/api/account/email", undefined, { method: "GET", origin: null, csrf: null }));
}

function readPending() {
  return pendingChange(request("/api/account/email/pending", undefined, { method: "GET", origin: null, csrf: null }));
}

function change(body: unknown, options: RequestOptions = {}) {
  return requestChange(request("/api/account/email/change-request", body, options));
}

function confirmCode(body: unknown, options: RequestOptions = {}) {
  return confirm(request("/api/account/email/confirm", body, options));
}

function primary(body: unknown, options: RequestOptions = {}) {
  return selectPrimary(request("/api/account/email/primary", body, options));
}

function remove(options: RequestOptions = {}) {
  return removePersonal(request("/api/account/email/personal", undefined, { method: "DELETE", ...options }));
}

async function textOf(response: Response) {
  return `${response.status} ${[...response.headers.entries()].join(";")} ${await response.text()}`;
}

describe("e-mail BFF routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const active = { status: "active", value: { session: activeSession, rotated: false } };
    routeMocks.authenticate.mockResolvedValue(active);
    routeMocks.authenticateMutation.mockResolvedValue(active);
    routeMocks.csrfToken.mockReturnValue("session-bound-csrf");
    routeMocks.revokeSession.mockResolvedValue(true);
    routeMocks.accessToken.mockResolvedValue("server-held-user-token");
    routeMocks.identity.mockResolvedValue(identityFixture);
    routeMocks.requestEmailChange.mockResolvedValue({ expiresAt });
    routeMocks.confirmEmail.mockResolvedValue(identityFixture);
    routeMocks.pendingEmailChange.mockResolvedValue(null);
    routeMocks.setPrimaryEmail.mockResolvedValue({ ...identityFixture, primary: "personal" });
    routeMocks.removePersonalEmail.mockResolvedValue({ ...identityFixture, personalEmail: null, personalEmailVerified: false });
    routeMocks.requireFreshSudo.mockResolvedValue(proof);
    routeMocks.clearSudo.mockResolvedValue(undefined);
    routeMocks.consumeKey.mockResolvedValue({ allowed: true, count: 1, retryAfterSeconds: 900 });
    routeMocks.listDismissals.mockResolvedValue(new Set());
    routeMocks.dismiss.mockResolvedValue(undefined);
    routeMocks.undeliverableAddresses.mockResolvedValue([]);
    routeMocks.skynotify = true;
    vi.useFakeTimers({ now: serverNow, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("GET /api/account/email", () => {
    it("answers both addresses, the primary and the CSRF proof, without subject, names, credentials or tokens", async () => {
      const response = await read();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.json();
      expect(body).toEqual({
        email: "ada@std.yildiz.edu.tr",
        emailVerified: true,
        primary: "school",
        schoolEmail: "ada@std.yildiz.edu.tr",
        verifiedYtu: true,
        personalEmail: "ada-personal@example.invalid",
        personalEmailVerified: true,
        clubEmail: "ada.lovelace@yildizskylab.com",
        csrfToken: "session-bound-csrf",
        primaryEmailNudge: "make-personal-primary",
        undeliverable: [],
      });
      expect(JSON.stringify(body)).not.toMatch(/2f0c5b4a|server-held|11111111-1111|credentials|Telefon|MacBook|Lovelace|account-fixture/);
      expect(routeMocks.identity).toHaveBeenCalledWith(bearer);
    });

    it.each([
      ["missing", 401, false],
      ["blocked", 401, true],
      ["unavailable", 503, false],
    ] as const)("answers the %s session outcome with %d", async (status, expected, clears) => {
      routeMocks.authenticate.mockResolvedValue({ status });
      const response = await read();
      expect(response.status).toBe(expected);
      expect(response.cookies.get(SESSION_COOKIE)?.value === "").toBe(clears);
      expect(routeMocks.identity).not.toHaveBeenCalled();
    });

    it("ends the local session when the bearer can no longer be refreshed and maps outages", async () => {
      routeMocks.accessToken.mockRejectedValueOnce(new AccountReauthenticationRequiredError());
      const ended = await read();
      expect(ended.status).toBe(401);
      expect(ended.cookies.get(SESSION_COOKIE)?.value).toBe("");
      expect(routeMocks.revokeSession).toHaveBeenCalledWith(activeSession.id);

      routeMocks.identity.mockRejectedValueOnce(new SkyAccountUnavailableError());
      const outage = await read();
      expect(outage.status).toBe(503);
      expect(outage.headers.get("retry-after")).toBe("3");

      routeMocks.identity.mockRejectedValueOnce(new SkyAccountContractError());
      const drift = await read();
      expect(drift.status).toBe(502);
      await expect(drift.json()).resolves.toMatchObject({ error: "upstream_error" });
    });
  });

  describe("K4c primary e-mail nudge", () => {
    it("names the nudge for a school-primary person and asks the store by the session's subject", async () => {
      routeMocks.identity.mockResolvedValue({ ...identityFixture, personalEmail: null, personalEmailVerified: false });
      const body = await (await read()).json();
      expect(body.primaryEmailNudge).toBe("add-personal");
      expect(routeMocks.listDismissals).toHaveBeenCalledWith("authenticated-subject");
    });

    it("drops a nudge the person dismissed, and every nudge once the primary is personal", async () => {
      routeMocks.listDismissals.mockResolvedValue(new Set(["make-personal-primary"]));
      expect((await (await read()).json()).primaryEmailNudge).toBeNull();
      routeMocks.listDismissals.mockResolvedValue(new Set());
      routeMocks.identity.mockResolvedValue({ ...identityFixture, primary: "personal", email: identityFixture.personalEmail });
      expect((await (await read()).json()).primaryEmailNudge).toBeNull();
    });

    it("still answers the addresses, without a nudge, when the dismissal store cannot be read", async () => {
      routeMocks.listDismissals.mockRejectedValue(new Error("relation does not exist"));
      const response = await read();
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.primaryEmailNudge).toBeNull();
      expect(body.schoolEmail).toBe("ada@std.yildiz.edu.tr");
    });

    function readNudge() {
      return nudgeRead(request("/api/account/email/nudge", undefined, { method: "GET", origin: null, csrf: null }));
    }

    it("answers the overview only the nudge, the address it names and the CSRF proof", async () => {
      const response = await readNudge();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        primaryEmailNudge: "make-personal-primary",
        personalEmail: "ada-personal@example.invalid",
        csrfToken: "session-bound-csrf",
      });
      routeMocks.identity.mockResolvedValue({ ...identityFixture, personalEmail: null, personalEmailVerified: false });
      expect(await (await readNudge()).json()).toEqual({
        primaryEmailNudge: "add-personal",
        personalEmail: null,
        csrfToken: "session-bound-csrf",
      });
    });

    it("answers no nudge, and nothing else, when there is none to show", async () => {
      routeMocks.listDismissals.mockResolvedValue(new Set(["make-personal-primary"]));
      expect(await (await readNudge()).json()).toEqual({ primaryEmailNudge: null });
    });

    it.each([
      ["the SPI is down", () => routeMocks.identity.mockRejectedValue(new SkyAccountUnavailableError())],
      ["the SPI drifted", () => routeMocks.identity.mockRejectedValue(new SkyAccountContractError())],
      ["the bearer is refused", () => routeMocks.identity.mockRejectedValue(problem("unauthorized"))],
      ["the bearer cannot be refreshed", () => routeMocks.accessToken.mockRejectedValue(new AccountReauthenticationRequiredError())],
      ["the store is down", () => routeMocks.listDismissals.mockRejectedValue(new Error("connection refused"))],
    ])("stays quiet with 200 and leaves the session alone when %s", async (_label, arrange) => {
      arrange();
      const response = await readNudge();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ primaryEmailNudge: null });
      expect(routeMocks.revokeSession).not.toHaveBeenCalled();
      expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
    });

    it.each([
      ["missing", 401],
      ["blocked", 401],
      ["unavailable", 503],
    ] as const)("answers the %s session outcome like the other reads", async (status, expected) => {
      routeMocks.authenticate.mockResolvedValue({ status });
      expect((await readNudge()).status).toBe(expected);
      expect(routeMocks.identity).not.toHaveBeenCalled();
    });

    function dismiss(body: unknown, options: RequestOptions = {}) {
      return dismissNudge(request("/api/account/email/nudge/dismiss", body, options));
    }

    it("stores the dismissal for the session's subject without Sudo mode, a budget or an SPI call", async () => {
      const response = await dismiss({ nudge: "add-personal" });
      expect(response.status).toBe(204);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(routeMocks.dismiss).toHaveBeenCalledWith("authenticated-subject", "add-personal");
      expect(routeMocks.requireFreshSudo).not.toHaveBeenCalled();
      expect(routeMocks.consumeKey).not.toHaveBeenCalled();
      expect(routeMocks.accessToken).not.toHaveBeenCalled();
      expect(routeMocks.identity).not.toHaveBeenCalled();
    });

    it("refuses a foreign origin, a missing CSRF proof and an ended session before storing anything", async () => {
      expect((await dismiss({ nudge: "add-personal" }, { origin: "https://evil.invalid" })).status).toBe(403);
      routeMocks.authenticateMutation.mockResolvedValueOnce({ status: "forbidden" });
      expect((await dismiss({ nudge: "add-personal" }, { csrf: null })).status).toBe(403);
      routeMocks.authenticateMutation.mockResolvedValueOnce({ status: "missing" });
      expect((await dismiss({ nudge: "add-personal" })).status).toBe(401);
      expect(routeMocks.dismiss).not.toHaveBeenCalled();
    });

    it.each([
      [{ nudge: "remove-personal" }],
      [{ nudge: "ADD-PERSONAL" }],
      [{}],
      [["add-personal"]],
      ["not json"],
    ])("answers 400 invalid_request for %j", async (body) => {
      const response = await dismiss(body);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_request");
      expect(routeMocks.dismiss).not.toHaveBeenCalled();
    });

    it("answers an outage of the store without claiming the dismissal was kept", async () => {
      routeMocks.dismiss.mockRejectedValue(new Error("connection refused"));
      const response = await dismiss({ nudge: "make-personal-primary" });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "unexpected", detail: "Bir sorun oluştu. Değişiklik yapılmadı.", code: "unexpected" });
    });
  });

  describe("GET /api/account/email/pending", () => {
    it("answers the change still waiting for its code, with the seconds left on the server's clock, spending nothing", async () => {
      routeMocks.pendingEmailChange.mockResolvedValue({ address: "ada@example.com", expiresAt, attemptsLeft: 4 });
      const response = await readPending();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        pending: { address: "ada@example.com", expiresAt, attemptsLeft: 4, secondsLeft: 240 },
      });
      expect(routeMocks.pendingEmailChange).toHaveBeenCalledWith(bearer);
      expect(routeMocks.requireFreshSudo).not.toHaveBeenCalled();
      expect(routeMocks.consumeKey).not.toHaveBeenCalled();
      expect(routeMocks.authenticateMutation).not.toHaveBeenCalled();
      expect(logAuthEvent).not.toHaveBeenCalled();
    });

    it("answers pending: null when nothing waits, so the page never logs a failed request for it", async () => {
      const response = await readPending();
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ pending: null });
    });

    it("maps the session outcomes, an ended bearer and outages like the e-mail read", async () => {
      routeMocks.authenticate.mockResolvedValueOnce({ status: "missing" });
      expect((await readPending()).status).toBe(401);
      routeMocks.authenticate.mockResolvedValueOnce({ status: "unavailable" });
      expect((await readPending()).status).toBe(503);

      routeMocks.pendingEmailChange.mockRejectedValueOnce(problem("unauthorized"));
      const ended = await readPending();
      expect(ended.status).toBe(401);
      expect(ended.cookies.get(SESSION_COOKIE)?.value).toBe("");
      expect(routeMocks.revokeSession).toHaveBeenCalledWith(activeSession.id);

      routeMocks.pendingEmailChange.mockRejectedValueOnce(new SkyAccountUnavailableError());
      const outage = await readPending();
      expect(outage.status).toBe(503);
      expect(outage.headers.get("retry-after")).toBe("3");
    });
  });

  describe("POST /api/account/email/change-request", () => {
    it("answers 428 sudo_required with the methods before the budget, the body or the SPI", async () => {
      routeMocks.requireFreshSudo.mockRejectedValue(new SudoRequiredError("missing", null));
      const response = await change({ address: "ada@example.com" });
      expect(response.status).toBe(428);
      await expect(response.json()).resolves.toEqual({
        error: "sudo_required",
        code: "sudo_required",
        reason: "missing",
        methods: ["password", "passkey", "totp"],
        fallback: null,
      });
      expect(routeMocks.requestEmailChange).not.toHaveBeenCalled();
      expect(routeMocks.consumeKey).not.toHaveBeenCalled();
      expect(logAuthEvent).toHaveBeenCalledWith({
        event: "email_action",
        requestId: "request-id",
        outcome: "failure",
        reason: "sudo_required",
        addressAction: "change_request",
      });
    });

    it("refuses a Microsoft re-authentication proof without an SPI token with 428 spi_token_required", async () => {
      routeMocks.requireFreshSudo.mockResolvedValue({ method: "reauth", sudoToken: null, expiresAt: proof.expiresAt });
      routeMocks.identity.mockResolvedValue({ ...identityFixture, credentials: { password: false, totp: [], passkeys: [] } });
      const response = await change({ address: "ada@example.com" });
      expect(response.status).toBe(428);
      await expect(response.json()).resolves.toMatchObject({ reason: "spi_token_required", fallback: "microsoft" });
      expect(routeMocks.requestEmailChange).not.toHaveBeenCalled();
    });

    it("forwards the normalised address with the sudo token and answers the deadline and the seconds left", async () => {
      const response = await change({ address: "  Ada@Example.com " });
      expect(response.status).toBe(202);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({ expiresAt, secondsLeft: 240 });
      expect(routeMocks.requestEmailChange).toHaveBeenCalledWith({ ...bearer, sudoToken }, { address: "ada@example.com" });
      expect(routeMocks.requireFreshSudo).toHaveBeenCalledWith(activeSession.id, { requestId: "request-id" });
      expect(routeMocks.consumeKey).toHaveBeenCalledWith("email_mutation", activeSession.id);
      expect(logAuthEvent).toHaveBeenCalledWith({
        event: "email_action",
        requestId: "request-id",
        outcome: "success",
        addressAction: "change_request",
      });
    });

    it("refuses what is not an address locally, naming the field", async () => {
      const cases: unknown[] = [
        { address: "" },
        { address: "   " },
        { address: "ada.example.com" },
        { address: "ada lovelace@example.com" },
        { address: `${"a".repeat(250)}@example.com` },
        { address: 42 },
        {},
      ];
      for (const body of cases) {
        const response = await change(body);
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toEqual({
          error: "invalid_address",
          code: "invalid_address",
          detail: "Geçerli bir e-posta adresi gir.",
          field: "address",
        });
      }
      expect(routeMocks.requestEmailChange).not.toHaveBeenCalled();
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({ reason: "invalid_address", addressAction: "change_request" }));
    });

    it("explains the SPI's refusal of a YTÜ address as the personal e-mail", async () => {
      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("email_school_domain", { detail: "Başka bir cümle." }));
      const school = await change({ address: "ada@std.yildiz.edu.tr" });
      expect(school.status).toBe(400);
      await expect(school.json()).resolves.toEqual({
        error: "email_school_domain",
        code: "email_school_domain",
        detail: "Okul adresi kişisel e-posta olamaz.",
        field: "address",
      });
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({
        reason: "email_school_domain",
        addressAction: "change_request",
        outcome: "failure",
      }));
    });

    it("explains the SPI's refusal of a club address as the personal e-mail", async () => {
      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("email_club_domain", { detail: "Başka bir cümle." }));
      const club = await change({ address: "ada@yildizskylab.com" });
      expect(club.status).toBe(400);
      await expect(club.json()).resolves.toEqual({
        error: "email_club_domain",
        code: "email_club_domain",
        detail: "Kulüp adresi kişisel e-posta olamaz.",
        field: "address",
      });
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({
        reason: "email_club_domain",
        addressAction: "change_request",
        outcome: "failure",
      }));
    });

    it("maps a taken, refused or unsendable address and the SPI's budgets", async () => {
      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("email_taken"));
      const taken = await change({ address: "ada@example.com" });
      expect(taken.status).toBe(409);
      await expect(taken.json()).resolves.toEqual({
        error: "email_taken",
        code: "email_taken",
        detail: "Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.",
        field: "address",
      });
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({ reason: "email_taken" }));

      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("invalid_request", { field: "address" }));
      const refused = await change({ address: "ada@std.yildiz.edu.tr" });
      expect(refused.status).toBe(400);
      await expect(refused.json()).resolves.toEqual({
        error: "invalid_address",
        code: "invalid_address",
        detail: "Bu adres kullanılamıyor; geçersiz ya da zaten kayıtlı.",
        field: "address",
      });

      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("email_not_sent"));
      const unsent = await change({ address: "ada@example.com" });
      expect(unsent.status).toBe(503);
      expect(unsent.headers.get("retry-after")).toBe("60");
      await expect(unsent.json()).resolves.toEqual({
        error: "email_not_sent",
        code: "email_not_sent",
        detail: "Doğrulama e-postası gönderilemedi. Lütfen daha sonra tekrar dene.",
      });
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({ reason: "email_not_sent" }));

      // The SPI answers the same 429 for its hourly code budget and for the shared 30-wide
      // `mutation` budget (claimed first), so the answer names both and blames neither.
      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("rate_limited"));
      const limited = await change({ address: "ada@example.com" });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("540");
      await expect(limited.json()).resolves.toEqual({
        error: "code_limit",
        code: "code_limit",
        detail: "Saatte en fazla üç kod gönderilir.",
        retryAfter: 540,
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "rate_limited", addressAction: "change_request" }));
    });

    it("discards a proof the SPI rejects and re-issues the 428 challenge", async () => {
      routeMocks.requestEmailChange.mockRejectedValue(problem("sudo_expired"));
      const response = await change({ address: "ada@example.com" });
      expect(response.status).toBe(428);
      await expect(response.json()).resolves.toMatchObject({ error: "sudo_required", reason: "expired" });
      expect(routeMocks.clearSudo).toHaveBeenCalledWith(activeSession.id);
      expect(logAuthEvent).toHaveBeenCalledWith(expect.objectContaining({ reason: "sudo_rejected_upstream" }));
    });

    it("rejects malformed bodies, wrong origins and a missing CSRF proof before contacting the SPI", async () => {
      const cases: Array<[Promise<Response>, number, string]> = [
        [change(`{"address":"ada@example.com"`), 400, "invalid_request"],
        [change("[]"), 400, "invalid_request"],
        [change({ address: `${"a".repeat(5_000)}@example.com` }), 413, "invalid_request"],
        [change({ address: "ada@example.com" }, { contentType: "text/plain" }), 400, "invalid_request"],
        [change({ address: "ada@example.com" }, { origin: "https://evil.invalid" }), 403, "forbidden"],
        [change({ address: "ada@example.com" }, { origin: null }), 403, "forbidden"],
      ];
      routeMocks.authenticateMutation.mockResolvedValueOnce({ status: "forbidden" });
      cases.push([change({ address: "ada@example.com" }, { csrf: null }), 403, "forbidden"]);
      for (const [answer, status, error] of cases) {
        const response = await answer;
        expect(response.status).toBe(status);
        await expect(response.json()).resolves.toMatchObject({
          error,
          code: error !== "invalid_request" ? error : status === 413 ? "request_too_large" : "request_malformed",
        });
      }
      expect(routeMocks.requestEmailChange).not.toHaveBeenCalled();
    });

    it("applies the local budget before the body and writes a rotated handle to every answer", async () => {
      routeMocks.consumeKey.mockResolvedValueOnce({ allowed: false, count: 11, retryAfterSeconds: 420 });
      const limited = await change({ address: "ada@example.com" });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("420");
      await expect(limited.json()).resolves.toMatchObject({ error: "rate_limited", retryAfter: 420 });
      expect(routeMocks.requestEmailChange).not.toHaveBeenCalled();

      routeMocks.authenticateMutation.mockResolvedValueOnce({
        status: "active",
        value: { session: activeSession, rotated: true, rotatedHandle: "rotated-handle-value" },
      });
      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("email_taken"));
      const rotated = await change({ address: "ada@example.com" });
      expect(rotated.status).toBe(409);
      expect(rotated.cookies.get(SESSION_COOKIE)?.value).toBe("rotated-handle-value");

      routeMocks.requestEmailChange.mockRejectedValueOnce(problem("unauthorized"));
      const ended = await change({ address: "ada@example.com" });
      expect(ended.status).toBe(401);
      expect(ended.cookies.get(SESSION_COOKIE)?.value).toBe("");
      expect(routeMocks.revokeSession).toHaveBeenCalledWith(activeSession.id);
    });
  });

  describe("POST /api/account/email/confirm", () => {
    it("confirms with the session only, dropping the spaces of a copied code", async () => {
      const response = await confirmCode({ code: "123 456" });
      expect(response.status).toBe(204);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
      expect(routeMocks.confirmEmail).toHaveBeenCalledWith(bearer, { code: "123456" });
      expect(routeMocks.requireFreshSudo).not.toHaveBeenCalled();
      expect(routeMocks.consumeKey).toHaveBeenCalledWith("email_confirm", activeSession.id);
      expect(logAuthEvent).toHaveBeenCalledWith({
        event: "email_action",
        requestId: "request-id",
        outcome: "success",
        addressAction: "confirm",
      });
    });

    it("refuses anything but six digits locally, so no attempt is spent, and logs it as a code field error", async () => {
      for (const body of [{ code: "12345" }, { code: "1234567" }, { code: "12a456" }, { code: "" }, { code: 123456 }, {}]) {
        const response = await confirmCode(body);
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toEqual({
          error: "invalid_request",
          code: "request_malformed",
          detail: "Kod 6 haneli olmalı.",
          field: "code",
        });
        expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "invalid_code", addressAction: "confirm" }));
      }
      expect(routeMocks.confirmEmail).not.toHaveBeenCalled();
    });

    it("keeps the generic wait for its own budget", async () => {
      routeMocks.confirmEmail.mockRejectedValueOnce(problem("rate_limited"));
      const limited = await confirmCode({ code: "123456" });
      expect(limited.status).toBe(429);
      await expect(limited.json()).resolves.toMatchObject({ error: "rate_limited", detail: "Çok fazla deneme yaptın. Biraz sonra yeniden dene." });
    });

    it("relays a wrong code with the tries left and tells an exhausted code apart in the log", async () => {
      routeMocks.confirmEmail.mockRejectedValueOnce(problem("invalid_email_code"));
      const wrong = await confirmCode({ code: "000000" });
      expect(wrong.status).toBe(400);
      await expect(wrong.json()).resolves.toEqual({
        error: "invalid_code",
        code: "invalid_code",
        detail: "Doğrulama kodu yanlış. 4 deneme hakkın kaldı.",
        attemptsLeft: 4,
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "invalid_code", addressAction: "confirm" }));

      routeMocks.confirmEmail.mockRejectedValueOnce(problem("invalid_email_code", {
        attemptsLeft: 0,
        detail: "Doğrulama kodu yanlış ve deneme hakkın bitti. Yeni bir kod iste.",
      }));
      const exhausted = await confirmCode({ code: "000000" });
      expect(exhausted.status).toBe(400);
      await expect(exhausted.json()).resolves.toMatchObject({ error: "invalid_code", attemptsLeft: 0 });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "code_exhausted" }));
    });

    it("maps a missing or expired change, an address taken meanwhile and the local budget", async () => {
      routeMocks.confirmEmail.mockRejectedValueOnce(problem("no_pending_email_change"));
      const missing = await confirmCode({ code: "123456" });
      expect(missing.status).toBe(404);
      await expect(missing.json()).resolves.toEqual({
        error: "no_pending_change",
        code: "no_pending_change",
        detail: "Bekleyen bir doğrulama kodu yok: süresi dolmuş ya da zaten kullanılmış olabilir. Yeni bir kod iste.",
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "no_pending_change" }));

      routeMocks.confirmEmail.mockRejectedValueOnce(problem("email_club_domain"));
      const club = await confirmCode({ code: "123456" });
      expect(club.status).toBe(400);
      await expect(club.json()).resolves.toEqual({
        error: "email_club_domain",
        code: "email_club_domain",
        detail: "Kulüp adresi kişisel e-posta olamaz.",
        field: "address",
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "email_club_domain", addressAction: "confirm" }));

      routeMocks.confirmEmail.mockRejectedValueOnce(problem("email_taken"));
      const taken = await confirmCode({ code: "123456" });
      expect(taken.status).toBe(409);
      await expect(taken.json()).resolves.toMatchObject({ error: "email_taken" });

      routeMocks.consumeKey.mockResolvedValueOnce({ allowed: false, count: 11, retryAfterSeconds: 300 });
      const limited = await confirmCode({ code: "123456" });
      expect(limited.status).toBe(429);
      await expect(limited.json()).resolves.toMatchObject({ error: "rate_limited", retryAfter: 300 });
      expect(routeMocks.confirmEmail).toHaveBeenCalledTimes(3);
    });
  });

  describe("POST /api/account/email/primary", () => {
    it("answers 428 before anything else and forwards the choice under sudo", async () => {
      routeMocks.requireFreshSudo.mockRejectedValueOnce(new SudoRequiredError("expired", null));
      const challenged = await primary({ which: "personal" });
      expect(challenged.status).toBe(428);
      expect(routeMocks.setPrimaryEmail).not.toHaveBeenCalled();

      const response = await primary({ which: "personal" });
      expect(response.status).toBe(204);
      expect(routeMocks.setPrimaryEmail).toHaveBeenCalledWith({ ...bearer, sudoToken }, { which: "personal" });
      expect(routeMocks.consumeKey).toHaveBeenCalledWith("email_mutation", activeSession.id);
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "success", addressAction: "primary" }));
    });

    it("refuses a choice that is neither address locally and logs it as a primary field error", async () => {
      for (const body of [{ which: "work" }, { which: "" }, { which: 1 }, {}]) {
        const response = await primary(body);
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toMatchObject({ error: "invalid_request", field: "which" });
        expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "invalid_primary", addressAction: "primary" }));
      }
      expect(routeMocks.setPrimaryEmail).not.toHaveBeenCalled();

      routeMocks.setPrimaryEmail.mockRejectedValueOnce(problem("invalid_request", { field: "which" }));
      expect((await primary({ which: "school" })).status).toBe(400);
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "invalid_primary" }));
    });

    it("relays the SPI's explanation of an unproven address", async () => {
      routeMocks.setPrimaryEmail.mockRejectedValueOnce(problem("email_not_verified"));
      const school = await primary({ which: "school" });
      expect(school.status).toBe(409);
      await expect(school.json()).resolves.toEqual({
        error: "email_not_verified",
        code: "email_not_verified",
        detail: "Bu adres henüz kanıtlanmadı. Kişisel adres için adrese gönderilen kodu gir; okul adresi için YTÜ hesabını bağla.",
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "email_not_verified", addressAction: "primary" }));
    });

    it("relays the SPI's refusal of a club address as the primary", async () => {
      routeMocks.setPrimaryEmail.mockRejectedValueOnce(problem("email_club_domain", {
        title: "Club address cannot be the primary e-mail",
        detail: "Kulüp adresleri birincil e-posta olamaz.",
        field: "which",
      }));
      const response = await primary({ which: "personal" });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        error: "email_club_domain",
        code: "email_club_domain",
        detail: "Kulüp adresleri birincil e-posta olamaz.",
        field: "which",
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "email_club_domain", addressAction: "primary" }));
    });
  });

  describe("DELETE /api/account/email/personal", () => {
    it("removes the personal address under sudo and answers 204", async () => {
      const response = await remove();
      expect(response.status).toBe(204);
      expect(routeMocks.removePersonalEmail).toHaveBeenCalledWith({ ...bearer, sudoToken });
      expect(routeMocks.consumeKey).toHaveBeenCalledWith("email_mutation", activeSession.id);
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "success", addressAction: "remove" }));
    });

    it("answers 428 without sudo and explains why a primary personal address without a fallback stays", async () => {
      routeMocks.requireFreshSudo.mockRejectedValueOnce(new SudoRequiredError("missing", null));
      expect((await remove()).status).toBe(428);
      expect(routeMocks.removePersonalEmail).not.toHaveBeenCalled();

      routeMocks.removePersonalEmail.mockRejectedValueOnce(problem("no_fallback_email"));
      const kept = await remove();
      expect(kept.status).toBe(409);
      await expect(kept.json()).resolves.toEqual({
        error: "no_fallback_email",
        code: "no_fallback_email",
        detail: "Kişisel e-posta şu anda birincil adresin ve yerine geçebilecek, YTÜ hesabıyla kanıtlanmış bir okul e-postan yok; kaldırılırsa giriş yapabileceğin bir adres kalmaz. Önce YTÜ hesabını bağla ya da başka bir kişisel adres ekle.",
      });
      expect(logAuthEvent).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "no_fallback_email", addressAction: "remove" }));
    });

    it("refuses a foreign origin before the session is read", async () => {
      const response = await remove({ origin: "https://evil.invalid" });
      expect(response.status).toBe(403);
      expect(routeMocks.authenticateMutation).not.toHaveBeenCalled();
      expect(routeMocks.removePersonalEmail).not.toHaveBeenCalled();
    });
  });

  it("never echoes an address or a code in any answer or log", async () => {
    routeMocks.requestEmailChange.mockRejectedValueOnce(problem("email_taken"));
    routeMocks.confirmEmail.mockRejectedValueOnce(problem("invalid_email_code"));
    routeMocks.confirmEmail.mockRejectedValueOnce(problem("no_pending_email_change"));
    const answers = [
      await change({ address: "secret.person@example.com" }),
      await change({ address: "secret.person@example.com" }),
      await change({ address: "secret person@example.com" }),
      await change({ address: "secret.person@example.com" }, { csrf: null, origin: "https://evil.invalid" }),
      await confirmCode({ code: "987654" }),
      await confirmCode({ code: "987654" }),
      await confirmCode({ code: "98765" }),
      await confirmCode({ code: "987654" }),
    ];
    for (const answer of answers) {
      const text = await textOf(answer);
      expect(text).not.toMatch(/secret/i);
      expect(text).not.toMatch(/98765/);
      expect(text).not.toContain(sudoToken);
      expect(text).not.toContain("server-held-user-token");
    }
    for (const call of vi.mocked(logAuthEvent).mock.calls) {
      const serialized = JSON.stringify(call);
      expect(serialized).not.toMatch(/secret|example\.com|98765/i);
      expect(serialized).not.toContain(sudoToken.slice(0, 30));
      expect(serialized).not.toContain("server-held-user-token");
    }
  });

  describe("SkyNotify delivery state", () => {
    /** An unsigned token in the contract's shape; only its `aud` matters here. */
    function token(aud: string[], marker = "first") {
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      return `${part({ alg: "none" })}.${part({ aud, marker })}.signature`;
    }
    const withSkyNotify = token(["account", "core", "skynotify"]);

    function readDelivery() {
      return deliveryRead(request("/api/account/email/delivery", undefined, { method: "GET", origin: null, csrf: null }));
    }

    beforeEach(() => {
      routeMocks.accessToken.mockResolvedValue(withSkyNotify);
    });

    it("names only the kinds of the person's own addresses, matched trimmed and case-blind", async () => {
      routeMocks.identity.mockResolvedValue({ ...identityFixture, primary: "personal", email: identityFixture.personalEmail });
      routeMocks.undeliverableAddresses.mockResolvedValue([" ADA-Personal@Example.invalid ", "stranger@example.invalid"]);
      const body = await (await read()).json();
      expect(body.undeliverable).toEqual(["primary", "personal"]);
      expect(routeMocks.undeliverableAddresses).toHaveBeenCalledWith(withSkyNotify);
    });

    it("marks the primary and the school e-mail when they are the same address", async () => {
      routeMocks.undeliverableAddresses.mockResolvedValue(["ada@std.yildiz.edu.tr"]);
      expect((await (await read()).json()).undeliverable).toEqual(["primary", "school"]);
    });

    it("ignores a former address SkyNotify still finds by the person's subject", async () => {
      // e.g. the old primary, returned through `recipient_sub` after the person moved to another address.
      routeMocks.identity.mockResolvedValue({ ...identityFixture, primary: "personal", email: identityFixture.personalEmail });
      routeMocks.undeliverableAddresses.mockResolvedValue(["ada-old-primary@example.invalid"]);
      expect((await (await read()).json()).undeliverable).toEqual([]);
      expect(await (await readDelivery()).json()).toEqual({ undeliverable: [] });

      routeMocks.undeliverableAddresses.mockResolvedValue(["ada-old-primary@example.invalid", "ada@std.yildiz.edu.tr"]);
      expect((await (await read()).json()).undeliverable).toEqual(["school"]);
      expect(await (await readDelivery()).json()).toEqual({ undeliverable: ["school"] });
    });

    it("names no primary that /email has no row for, on the page and the overview alike", async () => {
      // A pre-v2 primary next to a later personal address: the page shows it only in the primary choice.
      routeMocks.identity.mockResolvedValue({
        ...identityFixture,
        email: "ada@hotmail.invalid",
        primary: "none",
        personalEmail: "ada-new@example.invalid",
      });
      routeMocks.undeliverableAddresses.mockResolvedValue(["ada@hotmail.invalid"]);
      expect((await (await read()).json()).undeliverable).toEqual([]);
      expect(await (await readDelivery()).json()).toEqual({ undeliverable: [] });
    });

    it("answers /email without the warning when SkyNotify is slower than the page's budget", async () => {
      routeMocks.undeliverableAddresses.mockReturnValue(new Promise(() => undefined));
      const started = performance.now();
      const response = await read();
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.undeliverable).toEqual([]);
      expect(body.schoolEmail).toBe("ada@std.yildiz.edu.tr");
      expect(performance.now() - started).toBeLessThan(3_000);
    });

    it("keeps /email open, without the warning, when the token cannot be refreshed after SkyNotify's 401", async () => {
      routeMocks.accessToken.mockImplementation(async (_session: unknown, options?: { forceRefresh?: boolean }) => {
        if (options?.forceRefresh) throw new AccountReauthenticationRequiredError();
        return withSkyNotify;
      });
      routeMocks.undeliverableAddresses.mockRejectedValue(new SkyNotifyInboxError("unauthorized"));
      const response = await read();
      expect(response.status).toBe(200);
      expect((await response.json()).undeliverable).toEqual([]);
      expect(routeMocks.revokeSession).not.toHaveBeenCalled();
      expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
    });

    it("reads the overview's addresses with the token SkyNotify accepted after its 401", async () => {
      const refreshed = token(["account", "core", "skynotify"], "refreshed");
      routeMocks.accessToken.mockImplementation(async (_session: unknown, options?: { forceRefresh?: boolean }) =>
        options?.forceRefresh ? refreshed : withSkyNotify);
      routeMocks.undeliverableAddresses
        .mockRejectedValueOnce(new SkyNotifyInboxError("unauthorized"))
        .mockResolvedValueOnce(["ada-personal@example.invalid"]);
      expect(await (await readDelivery()).json()).toEqual({ undeliverable: ["personal"] });
      expect(routeMocks.identity).toHaveBeenCalledWith({ accessToken: refreshed });
    });

    it("ignores an address that is none of the person's", async () => {
      routeMocks.undeliverableAddresses.mockResolvedValue(["someone-else@example.invalid"]);
      expect((await (await read()).json()).undeliverable).toEqual([]);
    });

    it("never asks SkyNotify with a token that does not name it, nor without SkyNotify configured", async () => {
      routeMocks.accessToken.mockResolvedValue(token(["account", "core"]));
      expect((await (await read()).json()).undeliverable).toEqual([]);
      routeMocks.accessToken.mockResolvedValue("server-held-user-token");
      expect((await (await read()).json()).undeliverable).toEqual([]);
      routeMocks.accessToken.mockResolvedValue(withSkyNotify);
      routeMocks.skynotify = false;
      expect((await (await read()).json()).undeliverable).toEqual([]);
      expect(routeMocks.undeliverableAddresses).not.toHaveBeenCalled();
    });

    it("retries a SkyNotify 401 once with a force-refreshed token", async () => {
      const refreshed = token(["account", "core", "skynotify"], "refreshed");
      routeMocks.accessToken.mockImplementation(async (_session: unknown, options?: { forceRefresh?: boolean }) =>
        options?.forceRefresh ? refreshed : withSkyNotify);
      routeMocks.undeliverableAddresses
        .mockRejectedValueOnce(new SkyNotifyInboxError("unauthorized"))
        .mockResolvedValueOnce(["ada@std.yildiz.edu.tr"]);
      expect((await (await read()).json()).undeliverable).toEqual(["primary", "school"]);
      expect(routeMocks.undeliverableAddresses.mock.calls).toEqual([[withSkyNotify], [refreshed]]);
    });

    it.each([
      ["SkyNotify is down", () => routeMocks.undeliverableAddresses.mockRejectedValue(new SkyNotifyInboxError("unavailable"))],
      ["SkyNotify drifted", () => routeMocks.undeliverableAddresses.mockRejectedValue(new SkyNotifyInboxError("contract"))],
      ["SkyNotify refuses the refreshed token too", () => routeMocks.undeliverableAddresses.mockRejectedValue(new SkyNotifyInboxError("unauthorized"))],
      ["SkyNotify refuses the person", () => routeMocks.undeliverableAddresses.mockRejectedValue(new SkyNotifyInboxError("forbidden"))],
    ])("still answers the addresses, without a warning, when %s", async (_label, arrange) => {
      arrange();
      const response = await read();
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.undeliverable).toEqual([]);
      expect(body.schoolEmail).toBe("ada@std.yildiz.edu.tr");
    });

    it("answers the overview only the kinds, never SkyNotify's addresses or dates", async () => {
      routeMocks.undeliverableAddresses.mockResolvedValue(["ada-personal@example.invalid"]);
      const response = await readDelivery();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ undeliverable: ["personal"] });
      expect(text).not.toMatch(/@|example|2026/);
    });

    it("does not read the addresses for the overview when SkyNotify names none", async () => {
      expect(await (await readDelivery()).json()).toEqual({ undeliverable: [] });
      expect(routeMocks.identity).not.toHaveBeenCalled();
    });

    it.each([
      ["SkyNotify is down", () => routeMocks.undeliverableAddresses.mockRejectedValue(new SkyNotifyInboxError("unavailable"))],
      ["the SPI is down", () => {
        routeMocks.undeliverableAddresses.mockResolvedValue(["ada@std.yildiz.edu.tr"]);
        routeMocks.identity.mockRejectedValue(new SkyAccountUnavailableError());
      }],
      ["the bearer cannot be refreshed", () => routeMocks.accessToken.mockRejectedValue(new AccountReauthenticationRequiredError())],
    ])("keeps the overview quiet with 200 and leaves the session alone when %s", async (_label, arrange) => {
      arrange();
      const response = await readDelivery();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ undeliverable: [] });
      expect(routeMocks.revokeSession).not.toHaveBeenCalled();
      expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
    });

    it.each([
      ["missing", 401],
      ["blocked", 401],
      ["unavailable", 503],
    ] as const)("answers the %s session outcome like the other reads", async (status, expected) => {
      routeMocks.authenticate.mockResolvedValue({ status });
      expect((await readDelivery()).status).toBe(expected);
      expect(routeMocks.undeliverableAddresses).not.toHaveBeenCalled();
    });
  });
});

import { describe, expect, it, vi } from "vitest";
import { logAuthEvent, redactAuthMaterial, requestCorrelationId } from "@/server/auth/logging";

describe("authentication log redaction", () => {
  it("redacts authentication material and PII recursively", () => {
    expect(redactAuthMaterial({
      event: "failure",
      authorization: "Bearer secret",
      nested: { refreshToken: "refresh", email: "person@example.com" },
    })).toEqual({
      event: "failure",
      authorization: "[REDACTED]",
      nested: { refreshToken: "[REDACTED]", email: "[REDACTED]" },
    });
  });

  it("keeps the failed login's flow and allowlisted OAuth error", () => {
    expect(redactAuthMaterial({
      event: "oidc_login_failed",
      providerStage: "authorization_response",
      purpose: "ytu_link",
      oauthError: "access_denied",
    })).toEqual({
      event: "oidc_login_failed",
      providerStage: "authorization_response",
      purpose: "ytu_link",
      oauthError: "access_denied",
    });
  });

  it("keeps the e-mail page's action kind while any e-mail-named key is blanked", () => {
    expect(redactAuthMaterial({
      event: "email_action",
      addressAction: "confirm",
      reason: "code_exhausted",
      emailAction: "would-be-redacted",
    })).toEqual({
      event: "email_action",
      addressAction: "confirm",
      reason: "code_exhausted",
      emailAction: "[REDACTED]",
    });
  });
});

describe("authentication log line", () => {
  it("writes the event as one JSON line with the request ID and the material redacted", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    let lines: string[];
    try {
      logAuthEvent({ event: "sudo_attempt", requestId: "req-1", outcome: "failure", sudoMethod: "password", reason: "invalid_credentials" });
      logAuthEvent({ event: "local_logout", requestId: "req-2", outcome: "success" });
      lines = write.mock.calls.map(([chunk]) => String(chunk));
    } finally {
      write.mockRestore();
    }

    const [failure, success] = lines.map((line) => JSON.parse(line));
    expect(failure).toMatchObject({
      level: "warn",
      msg: "sudo_attempt",
      service: "account-center",
      request_id: "req-1",
      event: "sudo_attempt",
      outcome: "failure",
      sudoMethod: "password",
      reason: "invalid_credentials",
    });
    expect(failure).not.toHaveProperty("requestId");
    expect(success).toMatchObject({ level: "info", msg: "local_logout", request_id: "req-2" });
  });
});

describe("request correlation ID", () => {
  it("is the X-Request-Id header the proxy set, short or long", () => {
    for (const id of ["a", "req-1", "x".repeat(128)]) {
      expect(requestCorrelationId(new Request("https://my.yildizskylab.com/api/x", { headers: { "x-request-id": id } })))
        .toBe(id);
    }
  });

  it("is a fresh UUID for a malformed or missing header", () => {
    for (const headers of [{ "x-request-id": "bad id" }, {}] as Record<string, string>[]) {
      expect(requestCorrelationId(new Request("https://my.yildizskylab.com/api/x", { headers })))
        .toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

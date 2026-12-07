// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountAccessAuthorizer } from "@/server/access-gate/authorization";
import { spyOnLog } from "@/test/log-capture";
import { inRequestContext } from "@/test/request-context";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AccountAccessAuthorizer", () => {
  it("revokes every local subject session before returning blocked", async () => {
    const revokeSubject = vi.fn().mockResolvedValue(3);
    const warning = spyOnLog("warn");
    const authorizer = new AccountAccessAuthorizer(
      { decide: async () => "blocked", ready: async () => true },
      { revokeSubject },
    );

    await expect(authorizer.authorize("raw-subject", "request-12345678")).resolves.toBe("blocked");
    expect(revokeSubject).toHaveBeenCalledWith("raw-subject");
    expect(warning).toHaveBeenCalledOnce();
    expect(warning.mock.calls[0]?.[0]).not.toContain("raw-subject");
    expect(warning.mock.calls[0]?.[0]).toContain('"decision":"blocked"');
  });

  it("fails closed when blocked-session cleanup cannot be confirmed", async () => {
    spyOnLog("warn");
    const authorizer = new AccountAccessAuthorizer(
      { decide: async () => "blocked", ready: async () => true },
      { revokeSubject: async () => { throw new Error("database unavailable"); } },
    );

    await expect(authorizer.authorize("raw-subject", "request-12345678")).resolves.toBe(
      "unavailable",
    );
  });

  it("logs the request's own ID when the caller passes none", async () => {
    const info = spyOnLog("info");
    const authorizer = new AccountAccessAuthorizer(
      { decide: async () => "active", ready: async () => true },
      { revokeSubject: async () => 0 },
    );

    await inRequestContext("request-from-context", () => authorizer.requireActive("raw-subject"));

    expect(info).toHaveBeenCalledOnce();
    expect(JSON.parse(String(info.mock.calls[0]?.[0])).request_id).toBe("request-from-context");
  });
});

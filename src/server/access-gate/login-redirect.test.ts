// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountRoutes } from "@/config/account-routes";
import { loginRedirectPath } from "@/server/access-gate/login-redirect";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));

const from = (returnTo: string) => {
  request.headers = new Headers({ "x-sky-return-to": returnTo });
  return loginRedirectPath();
};

describe("loginRedirectPath", () => {
  beforeEach(() => {
    request.headers = new Headers();
  });

  it.each(accountRoutes.map(({ href }) => href))("comes back to %s", async (href) => {
    await expect(from(href)).resolves.toBe(`/login?returnTo=${encodeURIComponent(href)}`);
  });

  it("keeps the allow-listed query", async () => {
    await expect(from("/email?intent=add-personal&next=/security")).resolves.toBe("/login?returnTo=%2Femail%3Fintent%3Dadd-personal");
  });

  it.each([
    "https://attacker.invalid/security",
    "//attacker.invalid/security",
    "/\\attacker.invalid",
    "javascript:alert(1)",
    "/api/auth/logout",
    "/not-a-page",
  ])("never sends the person to %s", async (value) => {
    await expect(from(value)).resolves.toBe("/login?returnTo=%2F");
  });

  it("falls back to Ana sayfa when the proxy named no page", async () => {
    await expect(loginRedirectPath()).resolves.toBe("/login?returnTo=%2F");
  });
});

// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import meFixture from "../../../tests/fixtures/core-users-me.json";
import { loadClubProfilePage } from "@/server/club-profile/page-data";
import { CoreConsentError } from "@/server/core/consents-client";
import { CoreProfileUnavailableError } from "@/server/core/profile-client";
import { CoreSkyPassWalletError } from "@/server/core/skypass-wallet-client";
import type { CoreProfile } from "@/server/core/profile-client";
import { KeycloakAccountUnavailableError } from "@/server/keycloak-account/adapter";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  accessToken: vi.fn(),
  profile: vi.fn(),
  csrfToken: vi.fn(),
  getMe: vi.fn(),
  walletStatus: vi.fn(),
  consentList: vi.fn(),
  services: {} as Record<string, unknown>,
  redirect: vi.fn((destination: string) => {
    throw new Error(`redirect:${destination}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "opaque-handle" }) }),
  headers: async () => new Headers({ "x-sky-return-to": "/club-profile" }),
}));
vi.mock("@/server/auth/services", () => ({ getAuthServices: () => mocks.services }));

const session = { id: "session-id", subject: "user-id" };
const profile: CoreProfile = { ...meFixture, studentCardLinked: true };

function buildServices(options: { coreEnabled?: boolean } = {}) {
  return {
    sessionAccess: { authenticate: mocks.authenticate },
    sessions: { csrfToken: mocks.csrfToken },
    account: { accessToken: mocks.accessToken, profile: mocks.profile },
    coreProfile: options.coreEnabled === false ? null : {
      getMe: mocks.getMe,
      patchMe: vi.fn(),
      uploadProfilePicture: vi.fn(),
      deleteProfilePicture: vi.fn(),
      deleteStudentCard: vi.fn(),
    },
    coreSkyPassWallet: options.coreEnabled === false ? null : {
      status: mocks.walletStatus,
      googleSaveUrl: vi.fn(),
      revokeGoogle: vi.fn(),
      applePass: vi.fn(),
      revokeApple: vi.fn(),
    },
    coreConsents: options.coreEnabled === false ? null : { list: mocks.consentList, grant: vi.fn(), withdraw: vi.fn() },
  };
}

describe("loadClubProfilePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.services = buildServices();
    mocks.authenticate.mockResolvedValue({ status: "active", value: { session, rotated: false } });
    mocks.accessToken.mockResolvedValue("server-held-user-token");
    mocks.csrfToken.mockReturnValue("session-bound-csrf");
    mocks.getMe.mockResolvedValue(profile);
    mocks.walletStatus.mockResolvedValue({ google: { available: false, issued: false }, apple: { available: false, issued: false } });
    mocks.consentList.mockResolvedValue([]);
    mocks.profile.mockResolvedValue({
      username: "ada",
      firstName: "Ada",
      lastName: "Keycloak",
      email: "primary@example.invalid",
      emailVerified: true,
      attributes: { schoolEmail: "ada@std.yildiz.edu.tr", personalEmail: null, clubEmail: null, skyNumber: "SKY-KC", department: null, university: null },
      attributeMetadata: [],
    });
  });

  it("serves the identity summary and the club fields from a single core read", async () => {
    const data = await loadClubProfilePage();

    expect(data).toEqual({
      identity: {
        ok: true,
        value: {
          displayName: "Ada Lovelace",
          email: "ada@std.yildiz.edu.tr",
          schoolEmail: "ada@std.yildiz.edu.tr",
          skyNumber: "SKY-0000042",
        },
      },
      clubProfile: {
        status: "ready",
        value: expect.objectContaining({ faculty: "Elektrik-Elektronik Fakültesi", studentCardLinked: true, phone: "+905551112233" }),
      },
      skyPassWallet: { status: "hidden" },
      appleWallet: { status: "hidden" },
      teamPage: { status: "shown", value: "shown" },
      csrfToken: "session-bound-csrf",
    });
    expect(JSON.stringify(data)).not.toContain(meFixture.id);
    expect(mocks.profile).not.toHaveBeenCalled();
  });

  it("offers SkyPass in Google Wallet only while core says it is on", async () => {
    mocks.walletStatus.mockResolvedValue({ google: { available: true, issued: true }, apple: { available: false, issued: false } });

    expect((await loadClubProfilePage()).skyPassWallet).toEqual({ status: "ready", issued: true });
    expect(mocks.walletStatus).toHaveBeenCalledWith("server-held-user-token");
  });

  it("offers Apple Wallet apart from Google's, and a pass core can no longer renew without the button", async () => {
    const google = { available: false, issued: false };
    mocks.walletStatus.mockResolvedValue({ google, apple: { available: true, issued: false } });
    expect(await loadClubProfilePage()).toMatchObject({
      skyPassWallet: { status: "hidden" },
      appleWallet: { status: "ready", available: true, issued: false },
    });

    mocks.walletStatus.mockResolvedValue({ google, apple: { available: false, issued: true } });
    expect((await loadClubProfilePage()).appleWallet).toEqual({ status: "ready", available: false, issued: true });

    mocks.walletStatus.mockRejectedValue(new CoreSkyPassWalletError("unavailable"));
    expect((await loadClubProfilePage()).appleWallet).toEqual({ status: "hidden" });
  });

  it("reads the team page objection beside the profile, and hides the switch while core records no consents", async () => {
    mocks.consentList.mockResolvedValue([
      { purpose: "promotional", status: "active" },
      { purpose: "team_page_objection", status: "withdrawn" },
      { purpose: "team_page_objection", status: "active" },
    ]);
    expect((await loadClubProfilePage()).teamPage).toEqual({ status: "shown", value: "hidden" });
    expect(mocks.consentList).toHaveBeenCalledWith("server-held-user-token");

    mocks.consentList.mockResolvedValue([{ purpose: "promotional", status: "active" }]);
    expect((await loadClubProfilePage()).teamPage).toEqual({ status: "shown", value: "shown" });

    mocks.consentList.mockRejectedValue(new CoreConsentError("off"));
    expect((await loadClubProfilePage()).teamPage).toEqual({ status: "hidden" });

    mocks.consentList.mockRejectedValue(new CoreConsentError("unavailable"));
    const data = await loadClubProfilePage();
    expect(data.teamPage).toEqual({ status: "shown", value: null });
    expect(data.clubProfile).toMatchObject({ status: "ready" });
  });

  it("does not show the team page switch when the profile read failed or core is off", async () => {
    mocks.getMe.mockRejectedValue(new CoreProfileUnavailableError());
    expect((await loadClubProfilePage()).teamPage).toEqual({ status: "hidden" });
    expect(mocks.consentList).not.toHaveBeenCalled();

    mocks.services = buildServices({ coreEnabled: false });
    expect((await loadClubProfilePage()).teamPage).toEqual({ status: "hidden" });
  });

  it("hides the Wallet section when its status cannot be read, without failing the page", async () => {
    mocks.walletStatus.mockRejectedValue(new CoreSkyPassWalletError("not_found"));

    const data = await loadClubProfilePage();

    expect(data.skyPassWallet).toEqual({ status: "hidden" });
    expect(data.clubProfile).toMatchObject({ status: "ready" });
  });

  it("does not ask for the Wallet status when the profile read failed", async () => {
    mocks.getMe.mockRejectedValue(new CoreProfileUnavailableError());

    expect((await loadClubProfilePage()).skyPassWallet).toEqual({ status: "hidden" });
    expect(mocks.walletStatus).not.toHaveBeenCalled();
  });

  it("falls back to the Keycloak identity with a problem banner when core fails", async () => {
    mocks.getMe.mockRejectedValue(new CoreProfileUnavailableError());

    const data = await loadClubProfilePage();

    expect(data.clubProfile).toMatchObject({ status: "problem", problem: { status: 503, title: "Kulüp profili yüklenemedi" } });
    expect(data.identity).toEqual({
      ok: true,
      value: {
        displayName: "Ada Keycloak",
        email: "primary@example.invalid",
        schoolEmail: "ada@std.yildiz.edu.tr",
        skyNumber: "SKY-KC",
      },
    });
    expect(mocks.profile).toHaveBeenCalledWith(session);
  });

  it("reports the disabled state and still reads the Keycloak identity without core", async () => {
    mocks.services = buildServices({ coreEnabled: false });

    const data = await loadClubProfilePage();

    expect(data.clubProfile).toEqual({ status: "disabled" });
    expect(data.identity).toMatchObject({ ok: true, value: { displayName: "Ada Keycloak" } });
    expect(mocks.getMe).not.toHaveBeenCalled();
  });

  it("carries both problems when core and Keycloak fail", async () => {
    mocks.getMe.mockRejectedValue(new CoreProfileUnavailableError());
    mocks.profile.mockRejectedValue(new KeycloakAccountUnavailableError());

    const data = await loadClubProfilePage();

    expect(data.clubProfile).toMatchObject({ status: "problem", problem: { status: 503 } });
    expect(data.identity).toMatchObject({ ok: false, problem: { status: 503, title: "Hesap bilgileri yüklenemedi" } });
  });

  it("asks for a fresh login when the session token cannot be refreshed", async () => {
    mocks.accessToken.mockRejectedValue(new AccountReauthenticationRequiredError());
    mocks.profile.mockRejectedValue(new AccountReauthenticationRequiredError());

    const data = await loadClubProfilePage();

    expect(data.clubProfile).toMatchObject({ status: "problem", problem: { status: 401 } });
    expect(data.identity).toMatchObject({ ok: false, problem: { status: 401 } });
  });

  it("redirects sessions that are not active before reading anything", async () => {
    mocks.authenticate.mockResolvedValue({ status: "missing" });
    await expect(loadClubProfilePage()).rejects.toThrow("redirect:/login?returnTo=%2Fclub-profile");
    mocks.authenticate.mockResolvedValue({ status: "blocked" });
    await expect(loadClubProfilePage()).rejects.toThrow("redirect:/api/auth/session/end");
    mocks.authenticate.mockResolvedValue({ status: "unavailable" });
    await expect(loadClubProfilePage()).rejects.toThrow("redirect:/api/auth/unavailable");
    expect(mocks.getMe).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
  });
});

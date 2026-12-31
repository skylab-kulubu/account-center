import "server-only";

import { redirect } from "next/navigation";
import { currentAccountSession } from "@/server/access-gate/current-session";
import { loginRedirectPath } from "@/server/access-gate/login-redirect";
import { getAuthServices } from "@/server/auth/services";
import { readCurrentCoreProfile } from "@/server/club-profile/current-profile";
import { toClubProfileProblem } from "@/server/club-profile/problem";
import type { ClubProfileProblem } from "@/server/club-profile/problem";
import { toClubProfileView } from "@/server/club-profile/service";
import type { ClubProfileView } from "@/server/club-profile/service";
import { CoreConsentError } from "@/server/core/consents-client";
import type { CoreProfile } from "@/server/core/profile-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";
import type { AccountProfile } from "@/server/keycloak-account/types";
import { skyPassWalletServiceFor } from "@/server/skypass-wallet/service";
import { teamPageConsentServiceFor } from "@/server/team-page-consent/service";
import type { TeamPageConsentState } from "@/lib/team-page-consent";

export type ClubProfileState =
  | { status: "ready"; value: ClubProfileView }
  /** `CORE_API_URL` is unset: club-profile features are off in this environment. */
  | { status: "disabled" }
  | { status: "problem"; problem: ClubProfileProblem };

/** The identity summary shown above the club fields: name, primary e-mail and the YTÜ-derived values. */
export type ClubProfileIdentity = {
  displayName: string | null;
  email: string | null;
  schoolEmail: string | null;
  skyNumber: string | null;
};

/**
 * SkyPass in Google Wallet: `ready` only when core says Google Wallet is on.
 * Off, unreachable or refused, the section is simply not shown; the club
 * profile banner already speaks for a core that is down.
 */
export type SkyPassWalletState = { status: "hidden" } | { status: "ready"; issued: boolean };

/**
 * SkyPass in Apple Wallet: `hidden` while core's Apple Wallet is off, or core
 * does not know it yet. A person whose pass is still good while core issues
 * no new one (`available: false`, its certificate expired) sees the section
 * without the button, so a lost phone's pass can still be ended.
 */
export type AppleWalletState = { status: "hidden" } | { status: "ready"; available: boolean; issued: boolean };

/**
 * The "Ekip sayfaları" switch: `hidden` while core records no consents (no
 * `CORE_API_URL`, `CONTACT_CONSENT_KEY` unset, or a core without the routes)
 * or the club profile could not be read; `value: null` when core did not
 * answer the list. A core with the routes but without the
 * `team_page_objection` purpose shows the switch on and refuses turning it
 * off (`400`): release core first.
 */
export type TeamPageSectionState =
  | { status: "hidden" }
  | { status: "shown"; value: TeamPageConsentState | null };

export type ClubProfilePageData = {
  identity: { ok: true; value: ClubProfileIdentity } | { ok: false; problem: AccountProblem };
  clubProfile: ClubProfileState;
  skyPassWallet: SkyPassWalletState;
  appleWallet: AppleWalletState;
  teamPage: TeamPageSectionState;
  csrfToken: string;
};

function identityFromCore(profile: CoreProfile): ClubProfileIdentity {
  return {
    displayName: [profile.firstName, profile.lastName].filter(Boolean).join(" ") || null,
    email: profile.email,
    schoolEmail: profile.schoolEmail,
    skyNumber: profile.skyNumber,
  };
}

function identityFromKeycloak(profile: AccountProfile): ClubProfileIdentity {
  return {
    displayName: [profile.firstName, profile.lastName].filter(Boolean).join(" ") || null,
    email: profile.email,
    schoolEmail: profile.attributes.schoolEmail,
    skyNumber: profile.attributes.skyNumber,
  };
}

type SessionIdentity = { id: string; subject: string };

const walletsHidden = { skyPassWallet: { status: "hidden" }, appleWallet: { status: "hidden" } } as const;

async function loadWallets(
  services: Parameters<typeof skyPassWalletServiceFor>[0],
  session: SessionIdentity,
): Promise<Pick<ClubProfilePageData, "skyPassWallet" | "appleWallet">> {
  const wallet = skyPassWalletServiceFor(services);
  if (!wallet) return walletsHidden;
  try {
    const { google, apple } = await wallet.status(session);
    return {
      skyPassWallet: google.available ? { status: "ready", issued: google.issued } : { status: "hidden" },
      appleWallet: apple.available || apple.issued ? { status: "ready", ...apple } : { status: "hidden" },
    };
  } catch {
    return walletsHidden;
  }
}

async function loadTeamPage(
  services: Parameters<typeof teamPageConsentServiceFor>[0],
  session: SessionIdentity,
): Promise<TeamPageSectionState> {
  const consent = teamPageConsentServiceFor(services);
  if (!consent) return { status: "hidden" };
  try {
    return { status: "shown", value: await consent.read(session) };
  } catch (error) {
    return error instanceof CoreConsentError && error.failure === "off"
      ? { status: "hidden" }
      : { status: "shown", value: null };
  }
}

/**
 * Loads the club-profile page for the active session. The core profile is
 * the primary source: it carries the club fields and the shadow of the
 * Keycloak identity (name, primary and school e-mail, skyNumber) that core
 * keeps in step with Keycloak, so a healthy page costs one upstream call.
 * When core is off or fails, the identity summary is read from Keycloak
 * Account REST instead so the page still shows who the person is next to
 * the club-profile banner. The SkyPass Wallet status is read after the
 * profile (with the token that read just validated), and only when it
 * succeeded; so is the team page consent, beside it.
 */
export async function loadClubProfilePage(): Promise<ClubProfilePageData> {
  const services = getAuthServices();
  const authorization = await currentAccountSession();
  if (authorization.status === "blocked") redirect("/api/auth/session/end");
  if (authorization.status === "unavailable") redirect("/api/auth/unavailable");
  if (authorization.status !== "active") redirect(await loginRedirectPath());
  const session = authorization.value.session;
  const csrfToken = services.sessions.csrfToken(session.id);
  const coreProfile = readCurrentCoreProfile(services, session);

  let clubProfile: ClubProfileState = { status: "disabled" };
  if (coreProfile) {
    try {
      const profile = await coreProfile;
      const [wallets, teamPage] = await Promise.all([
        loadWallets(services, session),
        loadTeamPage(services, session),
      ]);
      return {
        identity: { ok: true, value: identityFromCore(profile) },
        clubProfile: { status: "ready", value: toClubProfileView(profile) },
        ...wallets,
        teamPage,
        csrfToken,
      };
    } catch (error) {
      clubProfile = { status: "problem", problem: toClubProfileProblem(error) };
    }
  }

  let identity: ClubProfilePageData["identity"];
  try {
    identity = { ok: true, value: identityFromKeycloak(await services.account.profile(session)) };
  } catch (error) {
    identity = { ok: false, problem: toAccountProblem(error) };
  }
  return { identity, clubProfile, ...walletsHidden, teamPage: { status: "hidden" }, csrfToken };
}

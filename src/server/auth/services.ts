import "server-only";

import { AesGcmSecretCipher } from "@/server/auth/crypto";
import {
  BackchannelLogoutService,
  KeycloakBackchannelLogoutVerifier,
} from "@/server/auth/backchannel-logout";
import { getAuthConfig, OIDC_TRANSACTION_TTL_SECONDS } from "@/server/auth/config";
import { OidcFlowService } from "@/server/auth/oidc-flow";
import { OAuth4WebApiProtocol } from "@/server/auth/oidc-protocol";
import { OidcTransactionStore } from "@/server/auth/oidc-transactions";
import {
  PostgresOidcTransactionRepository,
  PostgresBackchannelLogoutRepository,
  PostgresRateLimitRepository,
  PostgresSessionRepository,
  PostgresSudoRepository,
} from "@/server/auth/postgres-repositories";
import { AnonymousAuthRateLimiter } from "@/server/auth/rate-limit";
import { SessionManager } from "@/server/auth/sessions";
import { SudoVault } from "@/server/auth/sudo";
import { getDatabasePool } from "@/server/db/pool";
import { Keycloak26AccountReadAdapter } from "@/server/keycloak-account/adapter";
import { AccountReadService } from "@/server/keycloak-account/service";
import { getAccountAccessGateConfig } from "@/server/access-gate/config";
import { createAccountAccessGate } from "@/server/access-gate/gate";
import { AccountAccessAuthorizer } from "@/server/access-gate/authorization";
import { AccountSessionAccess } from "@/server/access-gate/session-access";
import { AccountDeletionOrchestrator } from "@/server/account-deletion/orchestrator";
import { CoreAccountDeletionHttpGateway } from "@/server/account-deletion/core-gateway";
import { PostgresAccountDeletionRepository } from "@/server/account-deletion/postgres-repository";
import { CoreAccessRequestsHttpClient } from "@/server/core/access-requests-client";
import { CoreAppPreferencesHttpClient } from "@/server/core/app-preferences-client";
import { CoreCommunicationPreferencesHttpClient } from "@/server/core/communication-preferences-client";
import { CoreConsentsHttpClient } from "@/server/core/consents-client";
import { CoreInvitationsHttpClient } from "@/server/core/invitations-client";
import { CoreMembershipHttpClient } from "@/server/core/membership-client";
import { CoreProfileHttpClient } from "@/server/core/profile-client";
import { CoreShellHttpClient } from "@/server/core/shell-client";
import { CoreSkyPassWalletHttpClient } from "@/server/core/skypass-wallet-client";
import { SkyAccountHttpClient } from "@/server/sky-account/client";
import { SkyNotifyInboxHttpClient } from "@/server/skynotify/inbox-client";
import { NoticeDismissals, PostgresNoticeDismissalRepository } from "@/server/notice-dismissals/store";

type AuthServices = ReturnType<typeof createAuthServices>;
const globalServices = globalThis as typeof globalThis & { accountCenterAuthServices?: AuthServices };

function createAuthServices() {
  const config = getAuthConfig();
  const pool = getDatabasePool();
  const cipher = new AesGcmSecretCipher(config.tokenEncryptionKey);
  const protocol = new OAuth4WebApiProtocol(config);
  const sessions = new SessionManager(
    new PostgresSessionRepository(pool),
    cipher,
    config.sessionHmacKey,
    {
      absoluteTtlSeconds: config.sessionAbsoluteTtlSeconds,
      upstreamSessionMaxSeconds: config.upstreamSessionMaxSeconds,
      idleTtlSeconds: config.sessionIdleTtlSeconds,
      rotationSeconds: config.sessionRotationSeconds,
      previousHandleGraceSeconds: config.previousHandleGraceSeconds,
    },
  );
  const accountAccess = new AccountAccessAuthorizer(
    createAccountAccessGate(getAccountAccessGateConfig(config.issuer)),
    sessions,
  );
  const sessionAccess = new AccountSessionAccess(sessions, accountAccess);
  const credentialAdapter = new Keycloak26AccountReadAdapter(config.issuer);
  const account = new AccountReadService(
    credentialAdapter,
    sessions,
    protocol,
    { issuer: config.issuer, clientId: config.clientId },
  );
  const transactions = new OidcTransactionStore(
    new PostgresOidcTransactionRepository(pool),
    cipher,
    OIDC_TRANSACTION_TTL_SECONDS,
  );
  const oidc = new OidcFlowService(protocol, transactions, sessions, accountAccess, {
    ytuIdpAlias: config.ytuIdpAlias,
  });
  const sudo = new SudoVault(new PostgresSudoRepository(pool), cipher);
  const skyAccount = new SkyAccountHttpClient(config.issuer);
  const noticeDismissals = new NoticeDismissals(new PostgresNoticeDismissalRepository(pool), config.sessionHmacKey);
  const coreProfile = config.coreApiUrl ? new CoreProfileHttpClient(config.coreApiUrl) : null;
  const coreSkyPassWallet = config.coreApiUrl ? new CoreSkyPassWalletHttpClient(config.coreApiUrl) : null;
  const coreCommunicationPreferences = config.coreApiUrl
    ? new CoreCommunicationPreferencesHttpClient(config.coreApiUrl)
    : null;
  const coreConsents = config.coreApiUrl ? new CoreConsentsHttpClient(config.coreApiUrl) : null;
  const coreInvitations = config.coreApiUrl ? new CoreInvitationsHttpClient(config.coreApiUrl) : null;
  const coreAccessRequests = config.coreApiUrl ? new CoreAccessRequestsHttpClient(config.coreApiUrl) : null;
  const coreAppPreferences = config.coreApiUrl ? new CoreAppPreferencesHttpClient(config.coreApiUrl) : null;
  const coreShell = config.coreApiUrl ? new CoreShellHttpClient(config.coreApiUrl) : null;
  const coreMembership = config.coreApiUrl ? new CoreMembershipHttpClient(config.coreApiUrl) : null;
  const skynotifyInbox = config.skynotifyApiUrl ? new SkyNotifyInboxHttpClient(config.skynotifyApiUrl) : null;
  const accountDeletion = config.accountErasure.mode === "enforce"
    ? new AccountDeletionOrchestrator(
        new PostgresAccountDeletionRepository(pool),
        new CoreAccountDeletionHttpGateway(config.accountErasure.coreApiUrl),
        sessions,
        cipher,
        config.sessionHmacKey,
        undefined,
        noticeDismissals,
      )
    : null;
  return {
    config,
    sessions,
    sessionAccess,
    accountAccess,
    oidc,
    account,
    accountDeletion,
    sudo,
    skyAccount,
    coreProfile,
    coreSkyPassWallet,
    coreCommunicationPreferences,
    coreConsents,
    coreInvitations,
    coreAccessRequests,
    coreAppPreferences,
    /** core `GET /v1/users/me/shell` (the app launcher); `null` when `CORE_API_URL` is unset. */
    coreShell,
    /** core `GET /v1/users/me/membership` (the yearly club membership); `null` when `CORE_API_URL` is unset. */
    coreMembership,
    skynotifyInbox,
    /** Push registrations in SkyNotify, separate from Keycloak sign-in sessions. */
    skynotifyDevices: skynotifyInbox,
    /** The same SkyNotify client, for `GET /v1/me/email-delivery`; `null` when `SKYNOTIFY_API_URL` is unset. */
    skynotifyEmailDelivery: skynotifyInbox,
    noticeDismissals,
    backchannelLogout: new BackchannelLogoutService(
      new KeycloakBackchannelLogoutVerifier(config),
      new PostgresBackchannelLogoutRepository(pool),
      config.sessionHmacKey,
    ),
    anonymousRateLimit: new AnonymousAuthRateLimiter(
      new PostgresRateLimitRepository(pool),
      config.sessionHmacKey,
      config.trustedProxy,
      config.trustedProxyRanges,
    ),
  };
}

export function getAuthServices() {
  globalServices.accountCenterAuthServices ??= createAuthServices();
  return globalServices.accountCenterAuthServices;
}

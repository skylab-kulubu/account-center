import "server-only";

import { randomUUID } from "node:crypto";
import { acceptedRequestId, REQUEST_ID_HEADER } from "@/lib/request-id";
import type { OAuthCallbackError } from "@/server/auth/oauth-callback-error";
import type { OidcFlowPurpose } from "@/server/auth/oidc-flow";
import type { OidcProviderStage } from "@/server/auth/oidc-protocol";
import { log } from "@/server/observability/log";
import { requestIdFromContext } from "@/server/observability/request-context";

const sensitiveKey = /(?:authorization|cookie|token|secret|code|state|nonce|verifier|email|name|subject|sid|credential)/i;

/**
 * The request's ID (`@/lib/request-id`). The proxy has already stamped a valid
 * one on every request it sees, so this is the header; the trace context's ID
 * and a fresh one are only fallbacks for a request that did not pass the proxy.
 */
export function requestCorrelationId(request: Request) {
  return acceptedRequestId(request.headers.get(REQUEST_ID_HEADER)) ?? requestIdFromContext() ?? randomUUID();
}

export function redactAuthMaterial(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAuthMaterial);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      sensitiveKey.test(key) ? "[REDACTED]" : redactAuthMaterial(child),
    ]),
  );
}

type AuthLog = {
  event:
    | "oidc_login_started"
    | "oidc_login_completed"
    | "oidc_login_failed"
    /** A present `sky_session_*` ID-token claim was malformed and ignored; never its value. */
    | "oidc_session_claims"
    | "local_logout"
    | "backchannel_logout"
    | "account_session_cleanup"
    /** A previous session handle came after its window; the session it was rotated out of was revoked. */
    | "session_reuse_detected"
    | "security_action"
    | "identity_action"
    | "identity_name_core_sync_failed"
    | "sudo_material_discarded"
    | "sudo_attempt"
    | "sudo_reauthentication_started"
    | "sudo_reauthentication_completed"
    | "sudo_authentication_failed"
    | "ytu_link_started"
    | "ytu_link_completed"
    | "email_action";
  /**
   * The request's ID when the caller holds it; without one the log line takes
   * it from the request's trace context (`@/server/observability/log`), never
   * a made-up one.
   */
  requestId?: string | undefined;
  outcome: "success" | "failure";
  providerStage?: OidcProviderStage;
  /**
   * `oidc_login_failed`: whose start or callback failed (`login`, `sudo` for
   * Sudo mode's Microsoft fallback, `ytu_link`). Absent when the callback
   * found no transaction (expired, used, another browser): only the
   * transaction knows whose it was.
   */
  purpose?: OidcFlowPurpose;
  /**
   * `oidc_login_failed`: the OAuth `error` the callback carried, allowlisted
   * (`other` for anything else); never `error_description`.
   */
  oauthError?: OAuthCallbackError;
  /** Proof kind of a sudo attempt; never the material itself. */
  sudoMethod?: "password" | "totp" | "passkey" | "email-code" | "reauth";
  /** Which security-page action ran; never a label, secret, code, attestation or credential id. */
  securityAction?:
    | "password"
    | "totp_setup"
    | "totp_confirm"
    | "passkey_options"
    | "passkey_register"
    | "credential_delete";
  /** Which identity-page action ran; never a name or username. */
  identityAction?: "name" | "username";
  /**
   * Which e-mail-page action ran; never an address or a code. (Named so that
   * the redaction below, which blanks every key mentioning e-mail, keeps it.)
   */
  addressAction?: "change_request" | "confirm" | "primary" | "remove";
  reason?:
    | "invalid_transaction"
    | "provider_unavailable"
    /** `oidc_login_failed`: the Keycloak session had ended (`sky_session_expires`, else `OIDC_UPSTREAM_SESSION_MAX_SECONDS` after its start). */
    | "upstream_session_expired"
    /** `oidc_session_claims`: a malformed claim was dropped; the cap came from the rest, at worst `auth_time` + `OIDC_UPSTREAM_SESSION_MAX_SECONDS`. */
    | "session_claim_ignored"
    | "contract_blocked"
    | "invalid_csrf"
    | "invalid_logout_token"
    | "replayed_logout_token"
    | "deleted_token_decrypt_failed"
    | "upstream_revocation_failed"
    | "invalid_token"
    | "rate_limited"
    | "local_session_revocation_failed"
    | "sudo_decrypt_failed"
    | "invalid_credentials"
    | "user_locked"
    | "method_unavailable"
    | "method_available"
    | "sudo_storage_failed"
    /** `sudo_authentication_failed`: why `POST sudo/authentication` did not yield a sudo token. */
    | "stale"
    | "refused"
    | "unavailable"
    | "contract"
    | "sudo_required"
    | "spi_token_required"
    | "sudo_rejected_upstream"
    | "policy_rejected"
    | "invalid_code"
    | "setup_expired"
    | "duplicate_label"
    | "already_registered"
    | "credential_not_found"
    | "webauthn_rejected"
    | "name_locked"
    | "invalid_name"
    | "invalid_username"
    | "username_taken"
    | "username_cooldown"
    | "core_disabled"
    | "core_rejected"
    | "already_linked"
    | "link_cancelled"
    | "link_failed"
    | "link_unverified"
    | "school_email_in_use"
    | "token_replace_failed"
    | "invalid_address"
    | "invalid_primary"
    /** `email_action`: a wrong code that used the last attempt; a new code is needed. */
    | "code_exhausted"
    | "no_pending_change"
    | "email_taken"
    | "email_school_domain"
    | "email_club_domain"
    | "email_not_verified"
    | "no_fallback_email"
    | "email_not_sent";
};

/** One JSON line (`@/server/observability/log`): `msg` is the event, `request_id` the request's ID, the rest redacted. */
export function logAuthEvent(entry: AuthLog) {
  const { requestId, ...fields } = entry;
  log(entry.outcome === "failure" ? "warn" : "info", entry.event, {
    ...(redactAuthMaterial(fields) as Record<string, unknown>),
    request_id: requestId,
  });
}

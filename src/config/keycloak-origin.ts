/** The Keycloak origin used when `OIDC_ISSUER` is not set (the production realm's host). */
export const DEFAULT_KEYCLOAK_ORIGIN = "https://e.yildizskylab.com";

/**
 * The origin of the configured Keycloak realm, for the security proxy's
 * `form-action`. The proxy cannot load the full auth configuration
 * (`getAuthConfig` needs every server secret), so it reads only the issuer:
 * unset means the production default; a value that is not an HTTPS URL fails
 * the proxy at startup instead of shipping a policy for the wrong host. The
 * strict realm-URL check stays in `src/server/auth/config.ts`.
 */
export function parseKeycloakOrigin(issuer: string | undefined): string {
  const trimmed = issuer?.trim();
  if (!trimmed) return DEFAULT_KEYCLOAK_ORIGIN;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("OIDC_ISSUER must be a valid HTTPS URL.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("OIDC_ISSUER must be a credential-free HTTPS URL.");
  }
  return url.origin;
}

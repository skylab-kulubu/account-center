import { describe, expect, it } from "vitest";
import { DEFAULT_KEYCLOAK_ORIGIN, parseKeycloakOrigin } from "@/config/keycloak-origin";

describe("parseKeycloakOrigin", () => {
  it("falls back to the production Keycloak origin when OIDC_ISSUER is unset or blank", () => {
    expect(DEFAULT_KEYCLOAK_ORIGIN).toBe("https://e.yildizskylab.com");
    expect(parseKeycloakOrigin(undefined)).toBe(DEFAULT_KEYCLOAK_ORIGIN);
    expect(parseKeycloakOrigin("  ")).toBe(DEFAULT_KEYCLOAK_ORIGIN);
  });

  it("keeps only the origin of the issuer", () => {
    expect(parseKeycloakOrigin("https://e.yildizskylab.com/realms/e-skylab")).toBe("https://e.yildizskylab.com");
    expect(parseKeycloakOrigin("https://sso.sandbox.example/realms/e-skylab")).toBe("https://sso.sandbox.example");
    expect(parseKeycloakOrigin("https://kc.example:8443/realms/x")).toBe("https://kc.example:8443");
  });

  it("refuses a value that is not a credential-free HTTPS URL", () => {
    expect(() => parseKeycloakOrigin("not a url")).toThrow("OIDC_ISSUER");
    expect(() => parseKeycloakOrigin("http://e.yildizskylab.com/realms/e-skylab")).toThrow("OIDC_ISSUER");
    expect(() => parseKeycloakOrigin("https://user:pass@e.yildizskylab.com/realms/e-skylab")).toThrow("OIDC_ISSUER");
  });
});

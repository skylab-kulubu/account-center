import "server-only";

import { ActiveSessionTokenDecryptError } from "@/server/auth/sessions";
import {
  AccountAccessTokenContractError,
  AccountAccessTokenExpiredError,
} from "@/server/keycloak-account/access-token";
import {
  KeycloakAccountForbiddenError,
  KeycloakAccountUnauthorizedError,
  KeycloakAccountUnavailableError,
} from "@/server/keycloak-account/adapter";
import { KeycloakAccountContractError } from "@/server/keycloak-account/schema";
import { AccountReauthenticationRequiredError } from "@/server/keycloak-account/service";

export type AccountProblem = {
  type: string;
  title: string;
  status: number;
  detail: string;
};

/** `failedTitle` names what failed; a route that writes passes its own ("Çıkış yapılamadı"). */
export function toAccountProblem(error: unknown, failedTitle = "Hesap bilgileri yüklenemedi"): AccountProblem {
  if (
    error instanceof KeycloakAccountContractError ||
    error instanceof AccountAccessTokenContractError ||
    error instanceof KeycloakAccountForbiddenError
  ) {
    return {
      type: "https://my.yildizskylab.com/problems/identity-contract",
      title: failedTitle,
      status: 502,
      detail: "Sayfayı yenile.",
    };
  }
  if (
    error instanceof AccountReauthenticationRequiredError ||
    error instanceof KeycloakAccountUnauthorizedError ||
    error instanceof AccountAccessTokenExpiredError
  ) {
    return {
      type: "https://my.yildizskylab.com/problems/reauthentication-required",
      title: "Yeniden giriş yapman gerekiyor",
      status: 401,
      detail: "Oturumunun süresi doldu.",
    };
  }
  if (error instanceof KeycloakAccountUnavailableError) {
    return {
      type: "https://my.yildizskylab.com/problems/identity-unavailable",
      title: failedTitle,
      status: 503,
      detail: "Biraz sonra yeniden dene.",
    };
  }
  if (error instanceof ActiveSessionTokenDecryptError) {
    return {
      type: "https://my.yildizskylab.com/problems/session-material",
      title: "Oturumun okunamadı",
      status: 500,
      detail: "Yeniden giriş yap.",
    };
  }
  return {
    type: "https://my.yildizskylab.com/problems/account-read",
    title: failedTitle,
    status: 500,
    detail: "Bir sorun oluştu. Yeniden dene.",
  };
}

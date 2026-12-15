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

const contractProblem: AccountProblem = {
  type: "https://my.yildizskylab.com/problems/identity-contract",
  title: "Hesap bilgileri yüklenemedi",
  status: 502,
  detail: "Sayfayı yenile.",
};

export function toAccountProblem(error: unknown): AccountProblem {
  if (
    error instanceof KeycloakAccountContractError ||
    error instanceof AccountAccessTokenContractError ||
    error instanceof KeycloakAccountForbiddenError
  ) {
    return contractProblem;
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
      title: "Hesap bilgileri yüklenemedi",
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
    title: "Hesap bilgileri yüklenemedi",
    status: 500,
    detail: "Bir sorun oluştu. Yeniden dene.",
  };
}

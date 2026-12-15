import "server-only";

import { CoreSkyPassWalletError } from "@/server/core/skypass-wallet-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";

/** RFC 7807 problem for the SkyPass Wallet routes; `retryAfterSeconds` accompanies a 429 or a 502 when known. */
export type SkyPassWalletProblem = AccountProblem & { code?: SkyPassWalletProblemCode; retryAfterSeconds?: number };

export type SkyPassWalletProblemCode =
  | "skypass_google_wallet_off"
  | "skypass_wallet_pass_ended"
  | "skypass_wallet_rate_limited"
  | "skypass_google_wallet_unavailable";

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

export const skyPassWalletDisabledProblem: SkyPassWalletProblem = {
  type: `${PROBLEM_BASE}skypass-wallet-off`,
  title: "Google Cüzdan kullanılamıyor",
  status: 503,
  detail: "Biraz sonra yeniden dene.",
  code: "skypass_google_wallet_off",
};

function withRetry(problem: SkyPassWalletProblem, seconds: number | null): SkyPassWalletProblem {
  return seconds === null ? problem : { ...problem, retryAfterSeconds: seconds };
}

export function toSkyPassWalletProblem(error: unknown): SkyPassWalletProblem {
  if (!(error instanceof CoreSkyPassWalletError)) return toAccountProblem(error);
  switch (error.failure) {
    case "off":
      return skyPassWalletDisabledProblem;
    case "ended":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-pass-ended`,
        title: "Pas hazırlanamadı",
        status: 409,
        detail: "Yeniden dene.",
        code: "skypass_wallet_pass_ended",
      };
    case "rate_limited":
      return withRetry({
        type: `${PROBLEM_BASE}skypass-wallet-rate-limited`,
        title: "Çok fazla deneme",
        status: 429,
        detail: "Bir dakika bekleyip yeniden dene.",
        code: "skypass_wallet_rate_limited",
      }, error.retryAfterSeconds);
    case "google_unavailable":
      return withRetry({
        type: `${PROBLEM_BASE}skypass-wallet-google-unavailable`,
        title: "Google Cüzdan açılamadı",
        status: 502,
        detail: "Biraz sonra yeniden dene.",
        code: "skypass_google_wallet_unavailable",
      }, error.retryAfterSeconds);
    case "unauthorized":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-reauthentication`,
        title: "Yeniden giriş yapman gerekiyor",
        status: 401,
        detail: "Oturumunun süresi doldu.",
      };
    case "forbidden":
    case "not_found":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-unavailable-for-account`,
        title: "SkyPass bu hesap için kullanılamıyor",
        status: 403,
        detail: "Sorun sürerse yönetim ekibine yaz.",
      };
    case "contract":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-contract`,
        title: "Google Cüzdan açılamadı",
        status: 502,
        detail: "Sayfayı yenile.",
      };
    case "rejected":
    case "invalid_input":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-rejected`,
        title: "Google Cüzdan açılamadı",
        status: 400,
        detail: "Sayfayı yenile.",
      };
    case "unavailable":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-core-unavailable`,
        title: "SkyPass yüklenemedi",
        status: 503,
        detail: "Biraz sonra yeniden dene.",
      };
  }
}

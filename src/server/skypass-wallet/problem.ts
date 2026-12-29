import "server-only";

import { CoreSkyPassWalletError } from "@/server/core/skypass-wallet-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";

/** RFC 7807 problem for the SkyPass Wallet routes; `retryAfterSeconds` accompanies a 429 or a 502 when known. */
export type SkyPassWalletProblem = AccountProblem & { code?: SkyPassWalletProblemCode; retryAfterSeconds?: number };

export type SkyPassWalletProblemCode =
  | "skypass_google_wallet_off"
  | "skypass_apple_wallet_off"
  | "skypass_apple_pass_revoked"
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

/** Off, or core's Apple certificate expired: core answers both the same way. */
export const appleWalletDisabledProblem: SkyPassWalletProblem = {
  type: `${PROBLEM_BASE}skypass-apple-wallet-off`,
  title: "Apple Cüzdan kullanılamıyor",
  status: 503,
  detail: "Şu anda yeni kart verilemiyor.",
  code: "skypass_apple_wallet_off",
};

/** The same answer to ending a pass: the pass is still active. */
export const appleWalletRevokeDisabledProblem: SkyPassWalletProblem = {
  ...appleWalletDisabledProblem,
  title: "Kart iptal edilemedi",
  detail: "Apple Cüzdan şu anda kapalı.",
};

function withRetry(problem: SkyPassWalletProblem, seconds: number | null): SkyPassWalletProblem {
  return seconds === null ? problem : { ...problem, retryAfterSeconds: seconds };
}

export function toSkyPassWalletProblem(error: unknown, failedTitle = "Google Cüzdan açılamadı"): SkyPassWalletProblem {
  if (!(error instanceof CoreSkyPassWalletError)) return toAccountProblem(error, failedTitle);
  switch (error.failure) {
    case "off":
      return skyPassWalletDisabledProblem;
    case "ended":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-pass-ended`,
        title: failedTitle,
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
        title: failedTitle,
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
        title: failedTitle,
        status: 502,
        detail: "Sayfayı yenile.",
      };
    case "revoked":
    case "rejected":
    case "invalid_input":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-rejected`,
        title: failedTitle,
        status: 400,
        detail: "Sayfayı yenile.",
      };
    case "unavailable":
      return {
        type: `${PROBLEM_BASE}skypass-wallet-core-unavailable`,
        title: failedTitle,
        status: 503,
        detail: "Biraz sonra yeniden dene.",
      };
  }
}

/** Apple Wallet's own answers; the rest reads the same for both Wallets. */
export function toAppleWalletProblem(
  error: unknown,
  failedTitle = "Apple Cüzdan kartı alınamadı",
  offProblem = appleWalletDisabledProblem,
): SkyPassWalletProblem {
  if (error instanceof CoreSkyPassWalletError) {
    if (error.failure === "off") return offProblem;
    if (error.failure === "revoked") {
      return {
        type: `${PROBLEM_BASE}skypass-apple-pass-revoked`,
        title: "Kart iptal edilmiş",
        status: 410,
        detail: "Yeniden ekle.",
        code: "skypass_apple_pass_revoked",
      };
    }
    if (error.failure === "not_found") {
      return {
        type: `${PROBLEM_BASE}skypass-wallet-account-inactive`,
        title: failedTitle,
        status: 404,
        detail: "Hesabın silinmeyi bekliyor.",
      };
    }
  }
  return toSkyPassWalletProblem(error, failedTitle);
}

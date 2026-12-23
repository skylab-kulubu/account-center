import "server-only";

import { CoreAccessRequestError } from "@/server/core/access-requests-client";
import type { CoreAccessRequestFailure } from "@/server/core/access-requests-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

const LIST_FAILED = "Ekip talepleri yüklenemedi";

const LATER = "Biraz sonra yeniden dene.";
const RELOAD = "Sayfayı yenile.";

/** The type's last part, which is also the answer's `code`, the status and what to do. */
const problems: Record<CoreAccessRequestFailure, readonly [type: string, status: number, detail: string]> = {
  target: ["access-request-target", 400, "Bu ekibe talep gönderilemiyor."],
  justification: ["access-request-justification", 400, "Gerekçe gönderilemedi. Kısalt ya da elle yaz."],
  member: ["access-request-member", 409, "Zaten bu ekiptesin."],
  open: ["access-request-open", 409, "Bu ekibe gönderdiğin talep bekliyor."],
  closed: ["access-request-closed", 409, "Bu talep artık beklemiyor."],
  limit: ["access-request-limit", 429, "Bekleyen 3 talebin var. Yenisi için birini geri çek."],
  rate: ["access-request-rate", 429, "Son 24 saatte 5 talep gönderdin. Yarın yeniden dene."],
  cooldown: ["access-request-cooldown", 429, "Bu ekibe 30 gün içinde yeniden talep gönderemezsin."],
  unauthorized: ["access-request-reauthentication", 401, "Oturumunun süresi doldu."],
  forbidden: ["access-request-forbidden", 403, "Bu hesapla ekip talebi gönderilemiyor."],
  not_found: ["access-request-not-found", 404, "Bu talep artık yok."],
  invalid_input: ["access-request-rejected", 400, RELOAD],
  contract: ["access-request-contract", 502, RELOAD],
  unavailable: ["access-request-core-unavailable", 503, LATER],
};

/** Turkish title and detail; the browser shows the detail and branches on the status and `code`. */
export function toAccessRequestProblem(error: unknown, failedTitle = LIST_FAILED): AccountProblem & { retryAfterSeconds?: number } {
  if (!(error instanceof CoreAccessRequestError)) return toAccountProblem(error, failedTitle);
  const [type, status, detail] = problems[error.failure];
  return {
    type: `${PROBLEM_BASE}${type}`,
    title: failedTitle,
    status,
    detail,
    ...(error.retryAfterSeconds !== null ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
  };
}

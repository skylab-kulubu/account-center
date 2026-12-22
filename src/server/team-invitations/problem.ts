import "server-only";

import { CoreInvitationError } from "@/server/core/invitations-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

export type TeamInvitationProblem = AccountProblem & { code?: string; retryAfterSeconds?: number };

const LIST_FAILED = "Davetler yüklenemedi";

/** Turkish title and detail for the page; the browser branches on `code` for one invitation's answers. */
export function toTeamInvitationProblem(error: unknown, failedTitle = LIST_FAILED): TeamInvitationProblem {
  if (!(error instanceof CoreInvitationError)) return toAccountProblem(error, failedTitle);
  const retry = error.retryAfterSeconds !== null ? { retryAfterSeconds: error.retryAfterSeconds } : {};
  switch (error.failure) {
    case "not_found":
      return {
        type: `${PROBLEM_BASE}team-invitation-not-found`,
        title: "Bu davet artık geçerli değil",
        status: 404,
        detail: "Değişiklik yapılmadı.",
      };
    case "void":
      return { type: `${PROBLEM_BASE}team-invitation-void`, title: "Bu davet artık geçerli değil", status: 410, detail: "Değişiklik yapılmadı." };
    case "expired":
      return { type: `${PROBLEM_BASE}team-invitation-expired`, title: "Bu davetin süresi doldu", status: 410, detail: "Değişiklik yapılmadı." };
    case "group_limit":
      return { type: `${PROBLEM_BASE}team-invitation-group-limit`, title: failedTitle, status: 409, detail: "Çok fazla grubun üyesisin." };
    case "team_blocked":
      return { type: `${PROBLEM_BASE}team-invitation-team-blocked`, title: failedTitle, status: 409, detail: "Bu ekibe şu an kimse eklenemiyor." };
    case "busy":
      return { type: `${PROBLEM_BASE}team-invitation-busy`, title: failedTitle, status: 409, detail: "Biraz sonra yeniden dene.", ...retry };
    case "unauthorized":
      return {
        type: `${PROBLEM_BASE}team-invitation-reauthentication`,
        title: "Yeniden giriş yapman gerekiyor",
        status: 401,
        detail: "Oturumunun süresi doldu.",
      };
    case "forbidden":
      return {
        type: `${PROBLEM_BASE}team-invitation-forbidden`,
        title: "Davetler bu hesap için kullanılamıyor",
        status: 403,
        detail: "Değişiklik yapılmadı.",
      };
    case "invalid_input":
      return { type: `${PROBLEM_BASE}team-invitation-rejected`, title: failedTitle, status: 400, detail: "Sayfayı yenile." };
    case "contract":
      return { type: `${PROBLEM_BASE}team-invitation-contract`, title: failedTitle, status: 502, detail: "Sayfayı yenile." };
    case "unavailable":
      return { type: `${PROBLEM_BASE}team-invitation-core-unavailable`, title: failedTitle, status: 503, detail: "Biraz sonra yeniden dene.", ...retry };
  }
}

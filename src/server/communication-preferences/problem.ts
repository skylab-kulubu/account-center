import "server-only";

import { RequestBodyError } from "@/server/auth/request-body";
import { CommunicationPreferencesInputError } from "@/server/communication-preferences/service";
import { CoreCommunicationPreferencesError } from "@/server/core/communication-preferences-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";

export type CommunicationPreferencesProblemCode =
  | "communication_preferences_disabled"
  | "communication_preferences_unavailable"
  | "communication_preference_teams_unavailable"
  | "communication_preference_team_unknown";

/** RFC 7807 problem for the preference routes and page; `retryAfterSeconds` accompanies a busy team tree when known. */
export type CommunicationPreferencesProblem = AccountProblem & {
  code?: CommunicationPreferencesProblemCode;
  retryAfterSeconds?: number;
};

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

/** `CORE_API_URL` is unset in this environment. */
export const communicationPreferencesDisabledProblem: CommunicationPreferencesProblem = {
  type: `${PROBLEM_BASE}communication-preferences-disabled`,
  title: "İletişim tercihleri kullanılamıyor",
  status: 503,
  detail: "Hesap e-postaların bundan etkilenmez.",
  code: "communication_preferences_disabled",
};

/** Core has the routes but `COMMUNICATION_PREFERENCE_KEY` is unset: the feature is not switched on yet. */
export const communicationPreferencesOffProblem: CommunicationPreferencesProblem = {
  type: `${PROBLEM_BASE}communication-preferences-unavailable`,
  title: "İletişim tercihleri henüz açık değil",
  status: 503,
  detail: "Giriş kodu, bilet ve sertifika gibi hesap e-postaların bundan etkilenmez.",
  code: "communication_preferences_unavailable",
};

function withRetry(problem: CommunicationPreferencesProblem, seconds: number | null): CommunicationPreferencesProblem {
  return seconds === null ? problem : { ...problem, retryAfterSeconds: seconds };
}

export function toCommunicationPreferencesProblem(error: unknown, failedTitle = "Tercihler yüklenemedi"): CommunicationPreferencesProblem {
  if (error instanceof CommunicationPreferencesInputError || error instanceof RequestBodyError) {
    if (error instanceof RequestBodyError && error.status === 413) {
      return {
        type: `${PROBLEM_BASE}communication-preferences-request-too-large`,
        title: "Tercihler kaydedilemedi",
        status: 413,
        detail: "Sayfayı yenile.",
      };
    }
    return {
      type: `${PROBLEM_BASE}communication-preferences-invalid`,
      title: "Tercihler kaydedilemedi",
      status: 400,
      detail: "Sayfayı yenile.",
    };
  }
  if (!(error instanceof CoreCommunicationPreferencesError)) return toAccountProblem(error, failedTitle);
  switch (error.failure) {
    case "off":
      return communicationPreferencesOffProblem;
    case "teams_unavailable":
      return withRetry({
        type: `${PROBLEM_BASE}communication-preferences-teams-unavailable`,
        title: failedTitle,
        status: 503,
        detail: "Biraz sonra yeniden dene.",
        code: "communication_preference_teams_unavailable",
      }, error.retryAfterSeconds);
    case "team_unknown":
      return {
        type: `${PROBLEM_BASE}communication-preferences-team-unknown`,
        title: "Bu ekip bulunamadı",
        status: 400,
        detail: "Sayfayı yenile.",
        code: "communication_preference_team_unknown",
      };
    case "unauthorized":
      return {
        type: `${PROBLEM_BASE}communication-preferences-reauthentication`,
        title: "Yeniden giriş yapman gerekiyor",
        status: 401,
        detail: "Oturumunun süresi doldu.",
      };
    case "forbidden":
    case "subject_inactive":
      return {
        type: `${PROBLEM_BASE}communication-preferences-forbidden`,
        title: "İletişim tercihleri bu hesap için kullanılamıyor",
        status: 403,
        detail: "Sorun sürerse yönetim ekibine yaz.",
      };
    case "contract":
      return {
        type: `${PROBLEM_BASE}communication-preferences-contract`,
        title: failedTitle,
        status: 502,
        detail: "Sayfayı yenile.",
      };
    case "rejected":
    case "invalid_input":
      return {
        type: `${PROBLEM_BASE}communication-preferences-rejected`,
        title: "Tercihler kaydedilemedi",
        status: 400,
        detail: "Sayfayı yenile.",
      };
    case "unavailable":
      return {
        type: `${PROBLEM_BASE}communication-preferences-core-unavailable`,
        title: failedTitle,
        status: 503,
        detail: "Biraz sonra yeniden dene.",
      };
  }
}

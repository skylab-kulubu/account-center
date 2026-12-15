import "server-only";

import { InboxInputError } from "@/server/inbox/service";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";
import { SkyNotifyInboxError } from "@/server/skynotify/inbox-client";

export type InboxProblem = AccountProblem & { code?: "inbox_disabled" | "inbox_not_enabled" };

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

/** `SKYNOTIFY_API_URL` is unset in this environment. */
export const inboxDisabledProblem: InboxProblem = {
  type: `${PROBLEM_BASE}inbox-disabled`,
  title: "Bildirimler kullanılamıyor",
  status: 503,
  detail: "Bildirimler burada görünmez.",
  code: "inbox_disabled",
};

export function toInboxProblem(error: unknown): InboxProblem {
  if (error instanceof InboxInputError) {
    return {
      type: `${PROBLEM_BASE}inbox-invalid`,
      title: "Bildirimler güncellenemedi",
      status: 400,
      detail: "Sayfayı yenile.",
    };
  }
  if (!(error instanceof SkyNotifyInboxError)) return toAccountProblem(error);
  switch (error.failure) {
    case "unauthorized":
      return {
        type: `${PROBLEM_BASE}inbox-reauthentication`,
        title: "Yeniden giriş yapman gerekiyor",
        status: 401,
        detail: "Oturumunun süresi doldu.",
      };
    case "forbidden":
      return {
        type: `${PROBLEM_BASE}inbox-forbidden`,
        title: "Bildirimler bu hesap için kullanılamıyor",
        status: 403,
        detail: "Sorun sürerse yönetim ekibine yaz.",
      };
    case "not_found":
      return {
        type: `${PROBLEM_BASE}inbox-item-not-found`,
        title: "Bildirim bulunamadı",
        status: 404,
        detail: "Sayfayı yenile.",
      };
    case "not_enabled":
      return {
        type: `${PROBLEM_BASE}inbox-not-enabled`,
        title: "Bildirimler henüz açık değil",
        status: 503,
        detail: "Açılınca burada görünür.",
        code: "inbox_not_enabled",
      };
    case "contract":
      return {
        type: `${PROBLEM_BASE}inbox-contract`,
        title: "Bildirimler yüklenemedi",
        status: 502,
        detail: "Sayfayı yenile.",
      };
    case "rejected":
    case "invalid_input":
      return {
        type: `${PROBLEM_BASE}inbox-rejected`,
        title: "Bildirimler güncellenemedi",
        status: 400,
        detail: "Sayfayı yenile.",
      };
    case "unavailable":
      return {
        type: `${PROBLEM_BASE}inbox-unavailable`,
        title: "Bildirimler yüklenemedi",
        status: 503,
        detail: "Biraz sonra yeniden dene.",
      };
  }
}

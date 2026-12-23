import "server-only";

import {
  CLUB_PROFILE_LINKEDIN_MAX_LENGTH,
  CLUB_PROFILE_TEXT_MAX_LENGTH,
} from "@/config/club-profile";
import type { ClubProfileEditableField } from "@/config/club-profile";
import { RequestBodyError } from "@/server/auth/request-body";
import {
  ClubProfilePictureError,
  ClubProfileValidationError,
} from "@/server/club-profile/validation";
import {
  CoreProfileContractError,
  CoreProfileForbiddenError,
  CoreProfileInvalidInputError,
  CoreProfileNotFoundError,
  CoreProfileRejectedError,
  CoreProfileUnauthorizedError,
  CoreProfileUnavailableError,
} from "@/server/core/profile-client";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import { toAccountProblem } from "@/server/keycloak-account/problem";

/** RFC 7807 problem for the club-profile surface; `field` names the rejected form field when there is one, `code` the cause when `type` covers several. */
export type ClubProfileProblem = AccountProblem & { code?: string; field?: ClubProfileEditableField };

const PROBLEM_BASE = "https://my.yildizskylab.com/problems/";

const fieldLabels: Readonly<Record<ClubProfileEditableField, string>> = {
  university: "Üniversite",
  faculty: "Fakülte",
  department: "Bölüm",
  linkedin: "LinkedIn bağlantısı",
};

export const clubProfileDisabledProblem: ClubProfileProblem = {
  type: `${PROBLEM_BASE}club-profile-disabled`,
  title: "Kulüp profili kullanılamıyor",
  status: 503,
  detail: "SKY numarası, öğrenci kartı ve kulüp bilgileri burada görünmez.",
};

/** A change to a field that follows the YTÜ login; `field` is set when the BFF caught it. */
function ytuManagedProblem(field?: ClubProfileEditableField): ClubProfileProblem {
  return {
    type: `${PROBLEM_BASE}club-profile-ytu-managed`,
    title: "Bu bilgi YTÜ hesabından gelir",
    status: 409,
    detail: "Üniversite, fakülte ve bölüm YTÜ hesabından gelir; buradan değiştirilemez.",
    ...(field ? { field } : {}),
  };
}

export const pictureTooLargeProblem: ClubProfileProblem = {
  type: `${PROBLEM_BASE}club-profile-picture`,
  title: "Fotoğraf çok büyük",
  status: 413,
  detail: "En fazla 5 MB bir PNG, JPEG ya da WebP seç.",
  code: "club_profile_picture_too_large",
};

/** Whether the failure came from the core client, as opposed to the Keycloak session or token path. */
export function isCoreProfileError(error: unknown) {
  return (
    error instanceof CoreProfileUnavailableError ||
    error instanceof CoreProfileUnauthorizedError ||
    error instanceof CoreProfileForbiddenError ||
    error instanceof CoreProfileNotFoundError ||
    error instanceof CoreProfileRejectedError ||
    error instanceof CoreProfileContractError ||
    error instanceof CoreProfileInvalidInputError
  );
}

function validationDetail(error: ClubProfileValidationError) {
  const label = error.field === "body" ? "Alan" : fieldLabels[error.field];
  switch (error.reason) {
    case "invalid_body":
      return "Bilgiler okunamadı. Sayfayı yenile.";
    case "unknown_field":
      return "Buradan yalnız üniversite, fakülte, bölüm ve LinkedIn bağlantısı değişir.";
    case "not_text":
      return `${label} metin olmalı.`;
    case "too_long":
      return error.field === "linkedin"
        ? `${label} en fazla ${CLUB_PROFILE_LINKEDIN_MAX_LENGTH} karakter olabilir.`
        : `${label} en fazla ${CLUB_PROFILE_TEXT_MAX_LENGTH} karakter olabilir.`;
    case "forbidden_characters":
      return `${label} geçersiz karakter içeriyor.`;
    case "linkedin_url":
      return "LinkedIn bağlantısı https://linkedin.com/ ya da https://www.linkedin.com/ ile başlamalı.";
    case "ytu_managed":
      return ytuManagedProblem().detail;
  }
}

function rejectedProblem(status: number): ClubProfileProblem {
  if (status === 413) return pictureTooLargeProblem;
  // Core answers 409 on /v1/users/me only for a YTÜ field change (`ytu_managed_field`).
  if (status === 409) return ytuManagedProblem();
  if (status === 415) {
    return {
      type: `${PROBLEM_BASE}club-profile-picture`,
      title: "Dosya türü desteklenmiyor",
      status: 415,
      detail: "PNG, JPEG ya da WebP seç.",
      code: "club_profile_picture_unsupported_type",
    };
  }
  if (status === 429) {
    return {
      type: `${PROBLEM_BASE}club-profile-rejected`,
      title: "Çok fazla deneme",
      status: 429,
      detail: "Biraz bekleyip yeniden dene.",
      code: "club_profile_rate_limited",
    };
  }
  return {
    type: `${PROBLEM_BASE}club-profile-rejected`,
    title: "Kaydedilemedi",
    status: 400,
    detail: "Bilgileri kontrol edip yeniden dene.",
  };
}

export function toClubProfileProblem(error: unknown, failedTitle = "Kulüp profili yüklenemedi"): ClubProfileProblem {
  if (error instanceof ClubProfileValidationError) {
    if (error.reason === "ytu_managed" && error.field !== "body") return ytuManagedProblem(error.field);
    return {
      type: `${PROBLEM_BASE}club-profile-invalid`,
      title: "Kaydedilemedi",
      status: 400,
      detail: validationDetail(error),
      ...(error.field === "body" ? {} : { field: error.field }),
    };
  }
  if (error instanceof ClubProfilePictureError) {
    if (error.reason === "too_large") return pictureTooLargeProblem;
    if (error.reason === "unsupported_type") {
      return {
        type: `${PROBLEM_BASE}club-profile-picture`,
        title: "Dosya türü desteklenmiyor",
        status: 415,
        detail: "PNG, JPEG ya da WebP seç.",
        code: "club_profile_picture_unsupported_type",
      };
    }
    return {
      type: `${PROBLEM_BASE}club-profile-picture`,
      title: "Dosya boş",
      status: 400,
      detail: "Başka bir fotoğraf seç.",
      code: "club_profile_picture_empty",
    };
  }
  if (error instanceof RequestBodyError) {
    if (error.status === 413) {
      return {
        type: `${PROBLEM_BASE}club-profile-request-too-large`,
        title: "Kaydedilemedi",
        status: 413,
        detail: "Gönderilen bilgi çok büyük.",
      };
    }
    return {
      type: `${PROBLEM_BASE}club-profile-invalid`,
      title: "Kaydedilemedi",
      status: 400,
      detail: "Sayfayı yenile.",
    };
  }
  if (error instanceof CoreProfileUnavailableError) {
    return {
      type: `${PROBLEM_BASE}club-profile-unavailable`,
      title: failedTitle,
      status: 503,
      detail: "Biraz sonra yeniden dene.",
    };
  }
  if (error instanceof CoreProfileUnauthorizedError) {
    return {
      type: `${PROBLEM_BASE}club-profile-reauthentication`,
      title: "Yeniden giriş yapman gerekiyor",
      status: 401,
      detail: "Oturumunun süresi doldu.",
    };
  }
  if (error instanceof CoreProfileForbiddenError) {
    return {
      type: `${PROBLEM_BASE}club-profile-forbidden`,
      title: "Bu işleme izin yok",
      status: 403,
      detail: "Sorun sürerse yönetim ekibine yaz.",
    };
  }
  if (error instanceof CoreProfileNotFoundError) {
    return {
      type: `${PROBLEM_BASE}club-profile-missing`,
      title: "Kulüp profili bulunamadı",
      status: 404,
      detail: "Hesabına bağlı bir kulüp profili yok. Yönetim ekibine yaz.",
    };
  }
  if (error instanceof CoreProfileRejectedError) return rejectedProblem(error.status);
  if (error instanceof CoreProfileContractError) {
    return {
      type: `${PROBLEM_BASE}club-profile-contract`,
      title: failedTitle,
      status: 502,
      detail: "Sayfayı yenile.",
    };
  }
  if (error instanceof CoreProfileInvalidInputError) {
    return {
      type: `${PROBLEM_BASE}club-profile-invalid`,
      title: "Kaydedilemedi",
      status: 400,
      detail: "Bilgileri kontrol edip yeniden dene.",
    };
  }
  return toAccountProblem(error, failedTitle);
}

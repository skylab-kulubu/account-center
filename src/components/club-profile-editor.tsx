"use client";

import {
  BookOpen,
  Camera,
  CircleUserRound,
  GraduationCap,
  Landmark,
  Link2,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button, ConfirmDialog, Notice } from "@skylab-kulubu/skylcn-ui";
import Image from "next/image";
import Link from "next/link";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { SettingsRow, StatusBadge } from "@/components/settings";
import { ActionProgress } from "@/components/ui-states";
import {
  CLUB_PROFILE_LINKEDIN_MAX_LENGTH,
  CLUB_PROFILE_PICTURE_FIELD,
  CLUB_PROFILE_PICTURE_MAX_BYTES,
  CLUB_PROFILE_PICTURE_TYPES,
  CLUB_PROFILE_TEXT_MAX_LENGTH,
  CLUB_PROFILE_YTU_FIELDS,
  clubProfileEditableFields,
  hasForbiddenCharacters,
  isClubProfilePictureType,
  isLinkedinProfileUrl,
} from "@/config/club-profile";
import type { ClubProfileEditableField } from "@/config/club-profile";
import type { ClubProfileView } from "@/server/club-profile/service";

type FormValues = Record<ClubProfileEditableField, string>;

type SafeProblem = {
  title: string;
  detail: string;
  status: number;
  field?: ClubProfileEditableField;
};

type Pending = "save" | "upload" | "remove" | null;

type Feedback =
  | { tone: "success"; message: string }
  | { tone: "danger"; problem: SafeProblem };

/** Where focus goes once the pending action has settled and the DOM reflects it. */
type FocusTarget =
  | { kind: "feedback" }
  | { kind: "remove-trigger" }
  | { kind: "field"; field: ClubProfileEditableField };

const LOGIN_HREF = "/login?returnTo=%2Fclub-profile";
const PICTURE_ACCEPT = CLUB_PROFILE_PICTURE_TYPES.join(",");

const fieldCopy: Readonly<Record<ClubProfileEditableField, { label: string; hint: string; placeholder: string }>> = {
  university: {
    label: "Üniversite",
    hint: "",
    placeholder: "Yıldız Teknik Üniversitesi",
  },
  faculty: {
    label: "Fakülte",
    hint: "",
    placeholder: "Elektrik-Elektronik Fakültesi",
  },
  department: {
    label: "Bölüm",
    hint: "",
    placeholder: "Bilgisayar Mühendisliği",
  },
  linkedin: {
    label: "LinkedIn bağlantısı",
    hint: "Boş bırakırsan bağlantı kaldırılır.",
    placeholder: "https://www.linkedin.com/in/kullanici-adin",
  },
};

const fieldIcons: Readonly<Record<ClubProfileEditableField, typeof GraduationCap>> = {
  university: GraduationCap,
  faculty: Landmark,
  department: BookOpen,
  linkedin: Link2,
};

const unavailableProblem: SafeProblem = {
  title: "Bağlantı kurulamadı",
  detail: "Değişiklik kaydedilmedi. Yeniden dene.",
  status: 503,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown, maximum = 512): value is string | null {
  return value === null || (typeof value === "string" && value.length <= maximum);
}

function httpUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Fail-closed parser for the BFF profile payload: nothing unexpected reaches the DOM. */
export function parseClubProfileView(value: unknown): ClubProfileView | null {
  if (
    !isObject(value) ||
    !optionalText(value.skyNumber) ||
    typeof value.studentCardLinked !== "boolean" ||
    !optionalText(value.schoolEmail) ||
    !optionalText(value.phone) ||
    !optionalText(value.university) ||
    !optionalText(value.faculty) ||
    !optionalText(value.department) ||
    !optionalText(value.linkedin) ||
    (value.profilePictureUrl !== null && !httpUrl(value.profilePictureUrl)) ||
    typeof value.ytuLinked !== "boolean" ||
    !optionalText(value.updatedAt, 64)
  ) return null;
  return {
    skyNumber: value.skyNumber,
    studentCardLinked: value.studentCardLinked,
    schoolEmail: value.schoolEmail,
    phone: value.phone,
    university: value.university,
    faculty: value.faculty,
    department: value.department,
    linkedin: value.linkedin,
    profilePictureUrl: value.profilePictureUrl as string | null,
    ytuLinked: value.ytuLinked,
    updatedAt: value.updatedAt,
  };
}

/** `editable` are the fields with an input; a problem about any other field is shown as a banner. */
function parseProblem(
  value: unknown,
  status: number,
  fallback: SafeProblem,
  editable: readonly ClubProfileEditableField[],
): SafeProblem {
  if (!isObject(value)) return { ...fallback, status };
  const field = typeof value.field === "string" && (editable as readonly string[]).includes(value.field)
    ? value.field as ClubProfileEditableField
    : undefined;
  return {
    title: typeof value.title === "string" && value.title.length <= 160 ? value.title : fallback.title,
    detail: typeof value.detail === "string" && value.detail.length <= 512 ? value.detail : fallback.detail,
    status,
    ...(field ? { field } : {}),
  };
}

async function responseJson(response: Response) {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

function formValuesOf(profile: ClubProfileView): FormValues {
  return {
    university: profile.university ?? "",
    faculty: profile.faculty ?? "",
    department: profile.department ?? "",
    linkedin: profile.linkedin ?? "",
  };
}

function dirtyFields(profile: ClubProfileView, values: FormValues) {
  const changes: Partial<FormValues> = {};
  for (const field of clubProfileEditableFields(profile.ytuLinked)) {
    const next = values[field].trim();
    if (next !== (profile[field] ?? "")) changes[field] = next;
  }
  return changes;
}

function localFieldError(field: ClubProfileEditableField, value: string): string | null {
  if (hasForbiddenCharacters(value)) {
    return `${fieldCopy[field].label} geçersiz karakter içeriyor.`;
  }
  const trimmed = value.trim();
  if (field === "linkedin") {
    if (trimmed.length > CLUB_PROFILE_LINKEDIN_MAX_LENGTH) return `LinkedIn bağlantısı en fazla ${CLUB_PROFILE_LINKEDIN_MAX_LENGTH} karakter olabilir.`;
    if (trimmed.length > 0 && !isLinkedinProfileUrl(trimmed)) {
      return "LinkedIn bağlantısı https://linkedin.com/ ya da https://www.linkedin.com/ ile başlamalı.";
    }
    return null;
  }
  if (trimmed.length > CLUB_PROFILE_TEXT_MAX_LENGTH) return `${fieldCopy[field].label} en fazla ${CLUB_PROFILE_TEXT_MAX_LENGTH} karakter olabilir.`;
  return null;
}

function localPictureError(file: File): string | null {
  if (!isClubProfilePictureType(file.type)) return "PNG, JPEG ya da WebP seç.";
  if (file.size === 0) return "Dosya boş; başka bir fotoğraf seç.";
  if (file.size > CLUB_PROFILE_PICTURE_MAX_BYTES) return "Fotoğraf 5 MB’den büyük; daha küçük bir dosya seç.";
  return null;
}

function FeedbackBanner({ feedback, focusRef }: { feedback: Feedback; focusRef: React.RefObject<HTMLDivElement | null> }) {
  if (feedback.tone === "success") {
    return (
      <Notice ref={focusRef} tabIndex={-1} className="mb-4" icon={ShieldCheck} tone="success">
        {feedback.message}
      </Notice>
    );
  }
  const { problem } = feedback;
  return (
    <Notice
      action={problem.status === 401 ? (
        <Button render={<Link href={LOGIN_HREF} />} size="sm" variant="link">Yeniden giriş yap</Button>
      ) : undefined}
      className="mb-4"
      title={problem.title}
      tone="danger"
    >
      {problem.detail}
    </Notice>
  );
}

export function ClubProfileEditor({ initial, csrfToken }: { initial: ClubProfileView; csrfToken: string }) {
  const [profile, setProfile] = useState(initial);
  const [values, setValues] = useState<FormValues>(() => formValuesOf(initial));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ClubProfileEditableField, string>>>({});
  const [pending, setPending] = useState<Pending>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [selection, setSelection] = useState<{ file: File; previewUrl: string } | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  /** The address the browser could not load (404, CSP): the card shows the empty state instead of a broken image. */
  const [failedPicture, setFailedPicture] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const removeTrigger = useRef<HTMLButtonElement>(null);
  const successFeedback = useRef<HTMLDivElement>(null);
  const fieldRefs = useRef<Partial<Record<ClubProfileEditableField, HTMLInputElement | null>>>({});
  const focusAfterUpdate = useRef<FocusTarget | null>(null);
  const idPrefix = useId();
  const pictureHeadingId = `${idPrefix}-picture`;
  const formHeadingId = `${idPrefix}-form`;

  useEffect(() => () => {
    if (selection) URL.revokeObjectURL(selection.previewUrl);
  }, [selection]);

  useEffect(() => {
    const target = focusAfterUpdate.current;
    if (!target || pending || confirmRemoval) return;
    focusAfterUpdate.current = null;
    const element = target.kind === "feedback"
      ? successFeedback.current
      : target.kind === "remove-trigger"
        ? removeTrigger.current
        : fieldRefs.current[target.field];
    if (element?.isConnected) element.focus();
  }, [confirmRemoval, feedback, fieldErrors, pending]);

  const editableFields = clubProfileEditableFields(profile.ytuLinked);
  const changes = dirtyFields(profile, values);
  const dirty = Object.keys(changes).length > 0;

  const applyProfile = useCallback((next: ClubProfileView) => {
    setProfile(next);
    setValues(formValuesOf(next));
    setFieldErrors({});
  }, []);

  const failWith = useCallback((response: Response, body: unknown, fallback: SafeProblem) => {
    const problem = parseProblem(body, response.status, fallback, clubProfileEditableFields(profile.ytuLinked));
    if (problem.field) {
      setFieldErrors({ [problem.field]: problem.detail });
      setFeedback(null);
      focusAfterUpdate.current = { kind: "field", field: problem.field };
      return;
    }
    setFeedback({ tone: "danger", problem });
  }, [profile.ytuLinked]);

  const request = useCallback(async (
    input: string,
    init: RequestInit,
    fallback: SafeProblem,
  ): Promise<{ profile: ClubProfileView; changed: boolean } | null> => {
    let response: Response;
    try {
      response = await fetch(input, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { ...(init.headers as Record<string, string> | undefined), "x-csrf-token": csrfToken },
      });
    } catch {
      setFeedback({ tone: "danger", problem: unavailableProblem });
      return null;
    }
    const body = await responseJson(response);
    if (!response.ok) {
      failWith(response, body, fallback);
      return null;
    }
    const parsed = isObject(body) ? parseClubProfileView(body.profile) : null;
    if (!parsed) {
      setFeedback({
        tone: "danger",
        problem: {
          title: "Kaydedilemedi",
          detail: "Sayfayı yenile.",
          status: 502,
        },
      });
      return null;
    }
    return { profile: parsed, changed: !(isObject(body) && body.changed === false) };
  }, [csrfToken, failWith]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const errors: Partial<Record<ClubProfileEditableField, string>> = {};
    for (const field of editableFields) {
      const error = localFieldError(field, values[field]);
      if (error) errors[field] = error;
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      const first = editableFields.find((field) => errors[field]);
      if (first) fieldRefs.current[first]?.focus();
      return;
    }
    if (!dirty) {
      setFeedback({ tone: "success", message: "Değişiklik yok." });
      return;
    }
    setPending("save");
    setFeedback(null);
    setFieldErrors({});
    try {
      const result = await request("/api/account/club-profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      }, {
        title: "Kaydedilemedi",
        detail: "Biraz sonra yeniden dene.",
        status: 500,
      });
      if (!result) return;
      applyProfile(result.profile);
      focusAfterUpdate.current = { kind: "feedback" };
      setFeedback({
        tone: "success",
        message: result.changed ? "Kaydedildi." : "Değişiklik yok.",
      });
    } finally {
      setPending(null);
    }
  };

  const resetForm = () => {
    setValues(formValuesOf(profile));
    setFieldErrors({});
  };

  const selectFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const error = localPictureError(file);
    if (error) {
      setSelection(null);
      setSelectionError(error);
      return;
    }
    setSelectionError(null);
    setSelection({ file, previewUrl: URL.createObjectURL(file) });
  };

  const clearSelection = () => {
    setSelection(null);
    setSelectionError(null);
  };

  const upload = async () => {
    if (!selection || pending) return;
    setPending("upload");
    setFeedback(null);
    try {
      const form = new FormData();
      form.set(CLUB_PROFILE_PICTURE_FIELD, selection.file, selection.file.name);
      const result = await request("/api/account/club-profile/picture", { method: "POST", body: form }, {
        title: "Fotoğraf yüklenemedi",
        detail: "Biraz sonra yeniden dene.",
        status: 500,
      });
      if (!result) return;
      setSelection(null);
      applyProfile(result.profile);
      focusAfterUpdate.current = { kind: "feedback" };
      setFeedback({ tone: "success", message: "Fotoğraf güncellendi." });
    } finally {
      setPending(null);
    }
  };

  const remove = async () => {
    if (pending) return;
    setPending("remove");
    setFeedback(null);
    try {
      const result = await request("/api/account/club-profile/picture", { method: "DELETE" }, {
        title: "Fotoğraf kaldırılamadı",
        detail: "Biraz sonra yeniden dene.",
        status: 500,
      });
      setConfirmRemoval(false);
      if (!result) {
        focusAfterUpdate.current = { kind: "remove-trigger" };
        return;
      }
      applyProfile(result.profile);
      focusAfterUpdate.current = { kind: "feedback" };
      setFeedback({ tone: "success", message: "Fotoğraf kaldırıldı." });
    } finally {
      setPending(null);
    }
  };

  const hasPicture = profile.profilePictureUrl !== null;
  const candidatePicture = selection?.previewUrl ?? profile.profilePictureUrl;
  const shownPicture = candidatePicture === failedPicture ? null : candidatePicture;

  return (
    <>
      {feedback ? <FeedbackBanner feedback={feedback} focusRef={successFeedback} /> : null}

      <section className="settings-section" aria-labelledby={pictureHeadingId}>
        <div className="settings-section__heading">
          <h2 id={pictureHeadingId}>Profil fotoğrafı</h2>
          <p>PNG, JPEG ya da WebP, en fazla 5 MB.</p>
        </div>
        <div className="profile-picture-card" data-preview={selection ? "" : undefined}>
          <span className="profile-picture-card__avatar" data-empty={shownPicture ? undefined : ""}>
            {shownPicture ? (
              <Image
                alt={selection ? "Yeni fotoğraf önizlemesi" : "Profil fotoğrafı"}
                height={96}
                onError={() => setFailedPicture(shownPicture)}
                src={shownPicture}
                unoptimized
                width={96}
              />
            ) : (
              <CircleUserRound aria-hidden="true" size={34} strokeWidth={1.5} />
            )}
          </span>
          <span className="profile-picture-card__copy">
            <strong>
              {selection ? "Yeni fotoğraf" : hasPicture ? "Fotoğraf yüklü" : "Fotoğraf yok"}
            </strong>
            <small>
              {selection
                ? `${selection.file.name} · ${Math.max(1, Math.round(selection.file.size / 1_024))} KB`
                : hasPicture ? "Kulüp uygulamalarında görünür." : "Eklersen kulüp uygulamalarında görünür."}
            </small>
            {selection ? <StatusBadge tone="warning">Yüklenmedi</StatusBadge> : null}
            {selectionError ? (
              <span className="field__error" role="alert">{selectionError}</span>
            ) : null}
          </span>
          <span className="profile-picture-card__actions">
            <input
              ref={fileInput}
              accept={PICTURE_ACCEPT}
              aria-label="Profil fotoğrafı dosyası"
              className="sr-only"
              disabled={pending !== null}
              onChange={selectFile}
              tabIndex={-1}
              type="file"
            />
            {selection ? (
              <>
                <Button type="button" disabled={pending !== null} onClick={() => void upload()} size="lg" variant="solid">
                  {pending === "upload" ? <ActionProgress label="Yükleniyor" /> : (
                    <><Upload aria-hidden="true" size={16} />Fotoğrafı yükle</>
                  )}
                </Button>
                <Button type="button" disabled={pending !== null} onClick={clearSelection} size="lg" variant="outline">
                  <X aria-hidden="true" size={16} />
                  Vazgeç
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => fileInput.current?.click()}
                  size="lg"
                  variant="primary"
                >
                  <Camera aria-hidden="true" size={16} />
                  {hasPicture ? "Fotoğrafı değiştir" : "Fotoğraf seç"}
                </Button>
                {hasPicture ? (
                  <Button
                    ref={removeTrigger}
                    type="button"
                    disabled={pending !== null}
                    onClick={() => setConfirmRemoval(true)}
                    size="lg"
                    variant="destructive"
                  >
                    <Trash2 aria-hidden="true" size={16} />
                    Fotoğrafı kaldır
                  </Button>
                ) : null}
              </>
            )}
          </span>
        </div>
      </section>

      <section className="settings-section" aria-labelledby={formHeadingId}>
        <div className="settings-section__heading">
          <h2 id={formHeadingId}>Kulüp bilgileri</h2>
        </div>
        {profile.ytuLinked ? (
          <div className="settings-group" role="group" aria-label="YTÜ hesabından gelen bilgiler">
            {CLUB_PROFILE_YTU_FIELDS.map((field) => {
              const Icon = fieldIcons[field];
              return (
                <SettingsRow
                  key={field}
                  icon={<Icon aria-hidden="true" size={19} />}
                  title={fieldCopy[field].label}
                  description={profile[field] ?? "YTÜ hesabında kayıtlı değil"}
                  trailing={<StatusBadge>YTÜ hesabından gelir</StatusBadge>}
                />
              );
            })}
          </div>
        ) : null}
        <form className="profile-form" noValidate onSubmit={(event) => void submit(event)}>
          {editableFields.map((field) => {
            const Icon = fieldIcons[field];
            const inputId = `${idPrefix}-${field}`;
            const hintId = `${inputId}-hint`;
            const errorId = `${inputId}-error`;
            const error = fieldErrors[field];
            return (
              <div className="field" key={field} data-invalid={error ? "" : undefined}>
                <label htmlFor={inputId}>
                  <Icon aria-hidden="true" size={16} />
                  {fieldCopy[field].label}
                </label>
                <input
                  ref={(element) => { fieldRefs.current[field] = element; }}
                  id={inputId}
                  aria-describedby={[error ? errorId : null, fieldCopy[field].hint ? hintId : null].filter(Boolean).join(" ") || undefined}
                  aria-invalid={error ? true : undefined}
                  autoComplete={field === "linkedin" ? "url" : "off"}
                  disabled={pending !== null}
                  inputMode={field === "linkedin" ? "url" : "text"}
                  maxLength={field === "linkedin" ? CLUB_PROFILE_LINKEDIN_MAX_LENGTH : CLUB_PROFILE_TEXT_MAX_LENGTH}
                  name={field}
                  onChange={(event) => {
                    const next = event.target.value;
                    setValues((previous) => ({ ...previous, [field]: next }));
                    if (error) setFieldErrors((previous) => ({ ...previous, [field]: undefined }));
                  }}
                  placeholder={fieldCopy[field].placeholder}
                  spellCheck={false}
                  type={field === "linkedin" ? "url" : "text"}
                  value={values[field]}
                />
                {error ? <span className="field__error" id={errorId} role="alert">{error}</span> : null}
                {fieldCopy[field].hint ? <span className="field__hint" id={hintId}>{fieldCopy[field].hint}</span> : null}
              </div>
            );
          })}
          <div className="form-actions">
            {dirty && pending === null ? (
              <Button type="button" onClick={resetForm} size="lg" variant="outline">
                <X aria-hidden="true" size={16} />
                Değişiklikleri geri al
              </Button>
            ) : null}
            <Button
              type="submit"
              aria-disabled={!dirty || pending !== null}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              disabled={pending !== null}
              size="lg"
              variant="solid"
            >
              {pending === "save" ? <ActionProgress label="Kaydediliyor" /> : (
                <><Save aria-hidden="true" size={16} />Kaydet</>
              )}
            </Button>
          </div>
        </form>
      </section>

      <ConfirmDialog
        open={confirmRemoval}
        onOpenChange={(open) => {
          if (open) return;
          setConfirmRemoval(false);
          focusAfterUpdate.current = { kind: "remove-trigger" };
        }}
        title="Fotoğraf kaldırılsın mı?"
        description="Fotoğrafın kulüp uygulamalarından kaldırılır."
        actionLabel="Fotoğrafı kaldır"
        stallMessage="Yanıt gelmedi. Sonuç gelince burada görünür."
        destructive
        pending={pending === "remove"}
        onAction={() => void remove()}
      />
    </>
  );
}

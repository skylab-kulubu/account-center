"use client";

import { BookOpen, CircleUserRound, GraduationCap, Landmark, Link2, Trash2 } from "lucide-react";
import { Button, ConfirmDialog, DialogFooter, Field, Input, Notice } from "@skylab-kulubu/skylcn-ui";
import Image from "next/image";
import Link from "next/link";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { fieldError } from "@/components/security-shared";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import { soleFieldClass, TaskBody, TaskDialog, taskFormClass } from "@/components/task-dialog";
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
  /** The row a dialog was opened from. */
  | { kind: "trigger" }
  | { kind: "field"; field: ClubProfileEditableField };

const LOGIN_HREF = "/login?returnTo=%2Fclub-profile";
const PICTURE_ACCEPT = CLUB_PROFILE_PICTURE_TYPES.join(",");

const fieldCopy: Readonly<Record<ClubProfileEditableField, { label: string; placeholder: string }>> = {
  university: {
    label: "Üniversite",
    placeholder: "Yıldız Teknik Üniversitesi",
  },
  faculty: {
    label: "Fakülte",
    placeholder: "Elektrik-Elektronik Fakültesi",
  },
  department: {
    label: "Bölüm",
    placeholder: "Bilgisayar Mühendisliği",
  },
  linkedin: {
    label: "LinkedIn bağlantısı",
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

function FeedbackBanner({ feedback, focusRef }: { feedback: Feedback; focusRef?: React.RefObject<HTMLDivElement | null> }) {
  if (feedback.tone === "success") {
    return <Notice ref={focusRef} tabIndex={-1} title={feedback.message} tone="success" />;
  }
  const { problem } = feedback;
  return (
    <Notice
      action={problem.status === 401 ? (
        <Button render={<Link href={LOGIN_HREF} />} size="sm" variant="link">Yeniden giriş yap</Button>
      ) : undefined}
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
  /** The field whose row was pressed: the dialog holds every field the person may change and starts on it. */
  const [editing, setEditing] = useState<ClubProfileEditableField | null>(null);
  /** The address the browser could not load (404, CSP): the card shows the empty state instead of a broken image. */
  const [failedPicture, setFailedPicture] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const successFeedback = useRef<HTMLDivElement>(null);
  const fieldRefs = useRef<Partial<Record<ClubProfileEditableField, HTMLInputElement | null>>>({});
  const focusAfterUpdate = useRef<FocusTarget | null>(null);
  const formTitleId = useId();

  useEffect(() => () => {
    if (selection) URL.revokeObjectURL(selection.previewUrl);
  }, [selection]);

  useEffect(() => {
    const target = focusAfterUpdate.current;
    if (!target || pending || confirmRemoval) return;
    focusAfterUpdate.current = null;
    const element = target.kind === "feedback"
      ? successFeedback.current
      : target.kind === "trigger"
        ? trigger.current
        : fieldRefs.current[target.field];
    if (element?.isConnected) element.focus();
  }, [confirmRemoval, editing, feedback, fieldErrors, pending, selection]);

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
    if (!dirty) return;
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
      setEditing(null);
      focusAfterUpdate.current = { kind: "feedback" };
      setFeedback({
        tone: "success",
        message: result.changed ? "Kaydedildi." : "Değişiklik yok.",
      });
    } finally {
      setPending(null);
    }
  };

  const edit = (field: ClubProfileEditableField, row: HTMLElement) => {
    trigger.current = row;
    setFeedback(null);
    setValues(formValuesOf(profile));
    setFieldErrors({});
    setEditing(field);
  };

  const closeForm = () => {
    setEditing(null);
    setFeedback(null);
    focusAfterUpdate.current = { kind: "trigger" };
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
    setFeedback(null);
    setSelection({ file, previewUrl: URL.createObjectURL(file) });
  };

  const clearSelection = () => {
    setSelection(null);
    setFeedback(null);
    focusAfterUpdate.current = { kind: "trigger" };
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
        focusAfterUpdate.current = { kind: "trigger" };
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
  const shownPicture = profile.profilePictureUrl === failedPicture ? null : profile.profilePictureUrl;
  const formTitle = profile.ytuLinked ? fieldCopy.linkedin.label : "Kulüp bilgileri";
  const inDialog = selection !== null || editing !== null;

  return (
    <>
      {feedback && !inDialog ? <FeedbackBanner feedback={feedback} focusRef={successFeedback} /> : null}
      {selectionError ? <Notice tone="danger">{selectionError}</Notice> : null}

      <SettingsGroup>
        <SettingsRow
          detail="PNG, JPEG ya da WebP, en fazla 5 MB."
          disabled={pending !== null}
          icon={(
            <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-muted-foreground">
              {shownPicture ? (
                <Image
                  alt="Profil fotoğrafı"
                  className="size-full object-cover"
                  height={96}
                  onError={() => setFailedPicture(shownPicture)}
                  src={shownPicture}
                  unoptimized
                  width={96}
                />
              ) : (
                <CircleUserRound aria-hidden="true" className="size-6" strokeWidth={1.5} />
              )}
            </span>
          )}
          onPress={(event) => {
            trigger.current = event.currentTarget;
            fileInput.current?.click();
          }}
          title={hasPicture ? "Fotoğrafı değiştir" : "Fotoğraf seç"}
        />
        {hasPicture ? (
          <SettingsRow
            disabled={pending !== null}
            icon={<span className="grid w-11 shrink-0 place-items-center text-destructive"><Trash2 aria-hidden="true" className="size-5" /></span>}
            onPress={(event) => {
              trigger.current = event.currentTarget;
              setConfirmRemoval(true);
            }}
            title="Fotoğrafı kaldır"
            tone="danger"
          />
        ) : null}
      </SettingsGroup>
      <input
        ref={fileInput}
        accept={PICTURE_ACCEPT}
        aria-label="Profil fotoğrafı dosyası"
        className="hidden"
        disabled={pending !== null}
        onChange={selectFile}
        tabIndex={-1}
        type="file"
      />

      <SettingsGroup
        footer={profile.ytuLinked ? "Üniversite, fakülte ve bölüm YTÜ hesabından gelir." : undefined}
        title="Kulüp bilgileri"
      >
        {profile.ytuLinked ? CLUB_PROFILE_YTU_FIELDS.map((field) => {
          const Icon = fieldIcons[field];
          return (
            <SettingsRow
              detail={profile[field] ?? "YTÜ hesabında kayıtlı değil"}
              icon={<Icon aria-hidden="true" />}
              key={field}
              title={fieldCopy[field].label}
            />
          );
        }) : null}
        {editableFields.map((field) => {
          const Icon = fieldIcons[field];
          return (
            <SettingsRow
              detail={profile[field] ?? "Eklenmedi"}
              disabled={pending !== null}
              icon={<Icon aria-hidden="true" />}
              key={field}
              onPress={(event) => edit(field, event.currentTarget)}
              title={fieldCopy[field].label}
            />
          );
        })}
      </SettingsGroup>

      {selection ? (
        <TaskDialog
          description={`${selection.file.name} · ${Math.max(1, Math.round(selection.file.size / 1_024))} KB`}
          onDismiss={clearSelection}
          pending={pending === "upload"}
          title="Yeni fotoğraf"
        >
          <TaskBody>
            {feedback ? <FeedbackBanner feedback={feedback} /> : null}
            <Image
              alt="Yeni fotoğraf önizlemesi"
              className="mx-auto size-40 rounded-full object-cover"
              height={160}
              src={selection.previewUrl}
              unoptimized
              width={160}
            />
          </TaskBody>
          <DialogFooter>
            <Button type="button" disabled={pending !== null} onClick={clearSelection} size="lg" variant="ghost">
              Vazgeç
            </Button>
            <Button type="button" disabled={pending !== null} onClick={() => void upload()} size="lg" variant="solid">
              {pending === "upload" ? <ActionProgress label="Yükleniyor" /> : "Fotoğrafı yükle"}
            </Button>
          </DialogFooter>
        </TaskDialog>
      ) : null}

      {editing ? (
        <TaskDialog onDismiss={closeForm} pending={pending === "save"} title={formTitle} titleId={formTitleId}>
          <form aria-labelledby={formTitleId} className={taskFormClass} noValidate onSubmit={(event) => void submit(event)}>
            <TaskBody>
              {feedback ? <FeedbackBanner feedback={feedback} /> : null}
              {editableFields.map((field) => {
                const error = fieldErrors[field];
                return (
                  <Field
                    className={editableFields.length === 1 ? soleFieldClass : undefined}
                    error={fieldError(error)}
                    key={field}
                    label={fieldCopy[field].label}
                  >
                    <Input
                      ref={(element) => { fieldRefs.current[field] = element; }}
                      autoComplete={field === "linkedin" ? "url" : "off"}
                      autoFocus={field === editing}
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
                  </Field>
                );
              })}
            </TaskBody>
            <DialogFooter>
              <Button type="button" disabled={pending !== null} onClick={closeForm} size="lg" variant="ghost">
                Vazgeç
              </Button>
              <Button type="submit" disabled={!dirty || pending !== null} size="lg" variant="solid">
                {pending === "save" ? <ActionProgress label="Kaydediliyor" /> : "Kaydet"}
              </Button>
            </DialogFooter>
          </form>
        </TaskDialog>
      ) : null}

      <ConfirmDialog
        open={confirmRemoval}
        onOpenChange={(open) => {
          if (open) return;
          setConfirmRemoval(false);
          focusAfterUpdate.current = { kind: "trigger" };
        }}
        title="Fotoğraf kaldırılsın mı?"
        actionLabel="Fotoğrafı kaldır"
        stallMessage="Yanıt gecikti; istek sürüyor."
        destructive
        pending={pending === "remove"}
        onAction={() => void remove()}
      />
    </>
  );
}

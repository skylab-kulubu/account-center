"use client";

import { useState } from "react";
import { Clock3, LockKeyhole, Trash2 } from "lucide-react";
import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import { useSudo } from "@/components/sudo-provider";
import { ACCOUNT_DELETION_BACKUP_RETENTION_DAYS } from "@/config/account-deletion";
import { isObject, runWithSudo } from "@/lib/security-client";

const CONFIRMATION = "HESABIMI SİL";

/**
 * Why the submit sent the person back. `sudo_required`: the Sudo mode proof
 * lapsed before the submit; `sudo_rejected`: core refused the proof sealed
 * into the confirmation (expired, or its Keycloak session ended), so nothing
 * was accepted and the vault has dropped it.
 */
export type AccountDeletionError =
  | "proof_expired"
  | "deletion_unavailable"
  | "sudo_required"
  | "sudo_rejected";

/**
 * `intent` is the person saying they want the account gone and `confirm` the
 * literal confirmation text. Sudo mode sits between the two and has no card
 * of its own: it is the dialog the provider opens, and its proof is also what
 * the BFF presents to core.
 */
type Step = "intent" | "confirm";

const copy = {
  sudoCancelled: "Kimliğin doğrulanmadı; hesabında değişiklik yapılmadı.",
  spiTokenRequired: "Kimliğini bir kez daha doğrulaman gerekiyor. Yeniden dene.",
  unavailable: "Hesap silme şu anda başlatılamıyor; hesabında değişiklik yapılmadı. Biraz sonra yeniden dene.",
  sessionEnded: "Oturumunun süresi doldu. Sayfayı yenile.",
} as const;

/**
 * What the deletion cannot reach, said before the person confirms: data
 * outlives it in backups for a bounded time, and addresses the account no
 * longer uses are not kept anywhere, so data held only under one of them
 * cannot be found (account-erasure ticket 20).
 */
const limits = [
  `Verilerin şifreli yedeklerde en çok ${ACCOUNT_DELETION_BACKUP_RETENTION_DAYS} gün daha kalır. Bu sürede bir yedekten geri dönülürse silme yeniden uygulanır.`,
  "Eski e-posta adreslerin saklanmaz. Bu yüzden yalnız eski bir adresinle kaydedilmiş veriler silinmeyebilir.",
] as const;

const errorFeedback: Record<AccountDeletionError, string> = {
  proof_expired: "Doğrulamanın süresi doldu. Kimliğini yeniden doğrula.",
  deletion_unavailable: copy.unavailable,
  sudo_required: "Doğrulamanın süresi doldu. Kimliğini yeniden doğrula.",
  sudo_rejected: "Kimliğin doğrulanamadı; hesabında değişiklik yapılmadı. Yeniden dene.",
};

/**
 * The delete-account flow in the order the person walks it: confirm the
 * intent, prove who they are with Sudo mode, and only then type the literal
 * confirmation and submit. `POST .../deletion/prepare` seals the Sudo mode
 * proof into the confirmation; there is no Keycloak round trip.
 */
export function AccountDeletionConfirmation({
  csrfToken,
  deletionError,
  enabled,
  reauthenticated,
}: {
  csrfToken: string;
  deletionError?: AccountDeletionError;
  enabled: boolean;
  reauthenticated: boolean;
}) {
  const { ensureSudo } = useSudo();
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  /** Once the person has started, the recovery message the page arrived with is spent. */
  const [attempted, setAttempted] = useState(false);
  // A reload inside the window still carries the proof cookie, so it lands on
  // the confirmation; a lapsed or refused sudo proof starts over.
  const [step, setStep] = useState<Step>(
    reauthenticated && deletionError !== "sudo_required" && deletionError !== "sudo_rejected"
      ? "confirm"
      : "intent",
  );
  const shownFeedback = feedback ??
    (attempted || !deletionError ? null : errorFeedback[deletionError]);

  const start = async () => {
    if (pending) return;
    setPending(true);
    setAttempted(true);
    setFeedback(null);
    try {
      if (!await ensureSudo()) {
        setFeedback(copy.sudoCancelled);
        return;
      }
      const outcome = await runWithSudo(
        () => fetch("/api/account/deletion/prepare", {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          headers: { "x-csrf-token": csrfToken },
        }),
        ensureSudo,
      );
      if (outcome.kind === "sudo_cancelled") {
        setFeedback(copy.sudoCancelled);
        return;
      }
      if (outcome.kind === "spi_token_required") {
        setFeedback(copy.spiTokenRequired);
        return;
      }
      if (outcome.kind !== "ok") {
        setFeedback(
          outcome.kind === "error" && outcome.status === 401 ? copy.sessionEnded : copy.unavailable,
        );
        return;
      }
      const next = isObject(outcome.body) ? outcome.body.step : null;
      if (next === "confirm") setStep("confirm");
      else setFeedback(copy.unavailable);
    } catch {
      setFeedback(copy.unavailable);
    } finally {
      setPending(false);
    }
  };

  const feedbackNote = shownFeedback ? (
    <Notice tone="warning">{shownFeedback}</Notice>
  ) : null;

  if (!enabled) {
    return (
      <>
        {feedbackNote}
        <div className="deletion-step" data-tone="muted">
          <strong>Hesap silme henüz açık değil</strong>
        </div>
      </>
    );
  }

  if (step === "intent") {
    return (
      <>
        {feedbackNote}
        <div className="deletion-step">
          <span className="deletion-step__icon" aria-hidden="true">
            <LockKeyhole size={18} />
          </span>
          <div>
            <strong>Kimliğini doğrula</strong>
            <p>Sonra onay metnini yazıp hesabını silersin.</p>
            <Button
              aria-busy={pending}
              disabled={pending}
              onClick={() => void start()}
              type="button"
              size="lg"
              variant="solid"
            >
              Devam et
            </Button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {feedbackNote}
      <div className="deletion-step" data-tone="danger">
        <span className="deletion-step__icon" aria-hidden="true">
          <Trash2 size={18} />
        </span>
        <div>
          <strong>Son onay</strong>
          <p>
            Bu işlem geri alınamaz. Onaylamak için
            {" "}<b>{CONFIRMATION}</b> yaz.
          </p>
          <ul className="deletion-step__limits">
            {limits.map((limit) => <li key={limit}>{limit}</li>)}
          </ul>
          <form action="/api/account/deletion" className="deletion-confirmation" method="post">
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <label htmlFor="account-deletion-confirmation">Onay metni</label>
            <input
              autoComplete="off"
              id="account-deletion-confirmation"
              name="confirmation"
              onChange={(event) => setConfirmation(event.currentTarget.value)}
              spellCheck={false}
              value={confirmation}
            />
            <Button
              className="mt-4 w-full"
              disabled={confirmation !== CONFIRMATION}
              type="submit"
              size="lg"
              variant="destructive"
            >
              Hesabı sil
            </Button>
          </form>
          <Notice className="mt-4" icon={Clock3} tone="info">
            Doğrulaman kısa süre geçerli; süre dolarsa baştan başla.
          </Notice>
        </div>
      </div>
    </>
  );
}

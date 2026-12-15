"use client";

import { Button, ConfirmDialog, DialogFooter, Notice } from "@skylab-kulubu/skylcn-ui";
import { Nfc } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DangerTextButton, SettingsRow } from "@/components/settings";
import { TaskBody, TaskDialog } from "@/components/task-dialog";

const CARD_ROUTE = "/api/account/club-profile/student-card";
const LINKED_COPY = "Kartı SkyApp’teki SkyPass ekranından bağla ya da değiştir.";

type Feedback = { tone: "success" | "danger"; message: string; login?: boolean } | null;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The BFF's own problem title, bounded; anything else gets the fallback. */
async function problemMessage(response: Response) {
  try {
    const body = await response.json() as unknown;
    if (isObject(body) && typeof body.title === "string" && body.title.length <= 160) return body.title;
  } catch {
    // fall through
  }
  return "Kart kaldırılamadı. Biraz sonra yeniden dene.";
}

/**
 * The student-card row of the club profile. A bound card can be removed
 * here: core clears the stored chip UID; binding stays in
 * sky-app. The UID itself never reaches the browser.
 */
export function StudentCardRow({ initialLinked, csrfToken }: { initialLinked: boolean; csrfToken: string }) {
  const [linked, setLinked] = useState(initialLinked);
  const [opened, setOpened] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<"trigger" | "feedback" | null>(null);

  useEffect(() => {
    if (opened || confirming || pending || !focusAfter.current) return;
    const target = focusAfter.current === "trigger" ? trigger.current : feedbackRef.current;
    focusAfter.current = null;
    if (target?.isConnected) target.focus();
  }, [opened, confirming, pending, linked, feedback]);

  const remove = async () => {
    if (pending) return;
    setPending(true);
    setFeedback(null);
    try {
      let response: Response;
      try {
        response = await fetch(CARD_ROUTE, {
          method: "DELETE",
          cache: "no-store",
          credentials: "same-origin",
          headers: { "x-csrf-token": csrfToken },
        });
      } catch {
        focusAfter.current = "trigger";
        setFeedback({ tone: "danger", message: "Bağlantı kurulamadı. Yeniden dene." });
        return;
      }
      if (!response.ok) {
        focusAfter.current = "trigger";
        setFeedback({ tone: "danger", message: await problemMessage(response), login: response.status === 401 });
        return;
      }
      setLinked(false);
      focusAfter.current = "feedback";
      setFeedback({ tone: "success", message: "Kart kaldırıldı." });
    } finally {
      setConfirming(false);
      setPending(false);
    }
  };

  return (
    <>
      <SettingsRow
        detail={linked ? "Bağlı" : `Bağlı değil. ${LINKED_COPY}`}
        disabled={pending}
        icon={<Nfc aria-hidden="true" />}
        onPress={linked ? (event) => {
          trigger.current = event.currentTarget;
          setOpened(true);
        } : undefined}
        title="Öğrenci kartı"
      />
      {feedback ? (
        <li className="p-3">
          <Notice
            ref={feedbackRef}
            action={feedback.login ? (
              <Button render={<Link href="/login?returnTo=%2Fclub-profile" />} size="sm" variant="link">Yeniden giriş yap</Button>
            ) : undefined}
            tabIndex={-1}
            tone={feedback.tone}
          >
            {feedback.message}
          </Notice>
        </li>
      ) : null}
      {opened ? (
        <TaskDialog
          description={LINKED_COPY}
          onDismiss={() => {
            focusAfter.current = "trigger";
            setOpened(false);
          }}
          title="Öğrenci kartı"
        >
          <TaskBody>{null}</TaskBody>
          <DialogFooter>
            <DangerTextButton
              onClick={() => {
                setOpened(false);
                setConfirming(true);
              }}
              type="button"
            >
              Kartı kaldır
            </DangerTextButton>
          </DialogFooter>
        </TaskDialog>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (open) return;
          focusAfter.current = "trigger";
          setConfirming(false);
        }}
        title="Kart kaldırılsın mı?"
        description="Kartın çip numarası silinir; kapıda bu kartla giriş yapamazsın."
        actionLabel="Kartı kaldır"
        stallMessage="Yanıt gecikti; istek sürüyor."
        destructive
        pending={pending}
        onAction={() => void remove()}
      />
    </>
  );
}

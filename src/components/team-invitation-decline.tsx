"use client";

import { CheckCircle2, Link2Off, MailX } from "lucide-react";
import { Button, Notice, TaskPage } from "@skylab-kulubu/skylcn-ui";
import type { TaskPageProps } from "@skylab-kulubu/skylcn-ui";
import { useRef, useState, useSyncExternalStore } from "react";
import { ActionProgress } from "@/components/ui-states";
import { declineKeyOf, TEAM_INVITATION_DECLINE_PATH } from "@/lib/team-invitations";

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

const failedCopy = {
  failed: "Davet reddedilemedi. Biraz sonra yeniden dene.",
  limited: "Çok fazla deneme oldu. Bir dakika sonra yeniden dene.",
};

/**
 * Declines the invitation of the mail's link. Nothing is sent until the
 * button is pressed: mail scanners and link previews open every address, and
 * some run the page's scripts. The key stays in the address (after the `#`,
 * which no browser sends) until it is used, so a reload or a second try still
 * has it, and leaves the address and the history entry then. The answer is the
 * same for every key, as core's is.
 */
export function TeamInvitationDecline() {
  // The server never sees the hash: `null` until the browser reads it.
  const hash = useSyncExternalStore<string | null>(subscribe, () => window.location.hash, () => null);
  const [state, setState] = useState<"idle" | "sending" | "limited" | "failed" | "done">("idle");
  const sending = useRef(false);

  async function decline() {
    const token = declineKeyOf(window.location.hash);
    if (!token || sending.current) return;
    sending.current = true;
    setState("sending");
    try {
      const response = await fetch("/api/invitations/decline", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (response.status !== 204) {
        setState(response.status === 429 ? "limited" : "failed");
        return;
      }
      setState("done");
      window.history.replaceState(null, "", TEAM_INVITATION_DECLINE_PATH);
    } catch {
      setState("failed");
    } finally {
      sending.current = false;
    }
  }

  let page: TaskPageProps;
  if (state === "done") {
    page = { icon: CheckCircle2, tone: "success", title: "Davet reddedildi", description: "Adresin silindi." };
  } else if (hash !== null && !declineKeyOf(hash)) {
    page = { icon: Link2Off, tone: "warning", title: "Bağlantı eksik", description: "Postadaki bağlantıyı yeniden aç." };
  } else {
    page = {
      icon: MailX,
      tone: "brand",
      title: "Ekip davetini reddet",
      description: "Davet kapanır, adresin silinir.",
      children: state === "failed" || state === "limited" ? <Notice tone="danger">{failedCopy[state]}</Notice> : undefined,
      actions: (
        <Button
          aria-disabled={state === "sending" || undefined}
          disabled={hash === null}
          onClick={() => void decline()}
          size="lg"
          type="button"
          variant="solid"
        >
          {state === "sending" ? <ActionProgress label="Reddediliyor" /> : "Daveti reddet"}
        </Button>
      ),
    };
  }
  // One TaskPage for every state, so its heading (a polite live region) reads the new state once.
  return <TaskPage {...page} align="center" />;
}

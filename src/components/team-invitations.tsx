"use client";

import { MailOpen, Users } from "lucide-react";
import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loginPath } from "@/components/security-shared";
import { SettingsList } from "@/components/settings";
import { ActionProgress, EmptyState } from "@/components/ui-states";
import { errorOf, isObject, responseJson, securityRequest } from "@/lib/security-client";
import { lastDayOf, TEAM_INVITATIONS_PATH } from "@/lib/team-invitations";
import type { TeamInvitation, TeamInvitationAction } from "@/lib/team-invitations";

const ROUTE = "/api/account/invitations";

/** How an invitation ended here; `gone` is one core no longer keeps for the person. */
type Outcome = "accepted" | "declined" | "expired" | "gone";

const outcomeCopy: Record<Outcome, string> = {
  accepted: "Ekibe katıldın.",
  declined: "Davet reddedildi.",
  expired: "Bu davetin süresi doldu.",
  gone: "Bu davet artık geçerli değil.",
};

/** Why an answer did not go through; the invitation still waits. */
type Failure = TeamInvitationAction | "groupLimit" | "teamBlocked";

const failedCopy: Record<Failure, string> = {
  accept: "Katılamadın. Biraz sonra yeniden dene.",
  decline: "Davet reddedilemedi. Biraz sonra yeniden dene.",
  groupLimit: "Çok fazla grubun üyesisin. Önce birinden ayrılman gerekiyor.",
  teamBlocked: "Bu ekibe şu an katılamıyorsun. Ekip liderine yaz.",
};

/** The refusals that trying again does not change; any other is the action's own sentence. */
function failureOf(action: TeamInvitationAction, code: string): Failure {
  if (code === "team_invitation_group_limit") return "groupLimit";
  if (code === "team_invitation_team_blocked") return "teamBlocked";
  return action;
}

/** What a refusal's `code` ends the invitation with; `null` leaves it waiting for another try. */
function endedBy(code: string): Outcome | null {
  if (code === "team_invitation_expired") return "expired";
  if (code === "team_invitation_void" || code === "team_invitation_not_found") return "gone";
  return null;
}

/**
 * One invitation: the Team, who invited, the last day and the two answers.
 * Once it has ended a sentence takes the buttons' place and the focus, so
 * neither the keyboard nor a screen reader is left on a removed button.
 */
function InvitationRow({ invitation, csrfToken }: { invitation: TeamInvitation; csrfToken: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<TeamInvitationAction | null>(null);
  const [failed, setFailed] = useState<Failure | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Two presses in one frame, before the buttons are drawn as busy, send one answer.
  const sending = useRef(false);
  const outcomeRef = useRef<HTMLParagraphElement>(null);

  // In the commit that removes the focused button, so the focus is never on the page's body.
  useLayoutEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  function end(as: Outcome) {
    setOutcome(as);
    // The pages the browser kept (this list, the overview, Yetkiler) were drawn before the answer.
    router.refresh();
  }

  async function answer(action: TeamInvitationAction) {
    if (sending.current) return;
    sending.current = true;
    setPending(action);
    setFailed(null);
    try {
      const response = await securityRequest({ method: "POST", path: `${ROUTE}/${invitation.id}/${action}`, csrfToken });
      if (response.ok) {
        end(action === "accept" ? "accepted" : "declined");
        return;
      }
      if (response.status === 401) {
        router.replace(loginPath(TEAM_INVITATIONS_PATH));
        return;
      }
      const code = errorOf(await responseJson(response));
      const ended = endedBy(code);
      if (ended) end(ended);
      else setFailed(failureOf(action, code));
    } catch {
      setFailed(action);
    } finally {
      sending.current = false;
      setPending(null);
    }
  }

  const { teamName, inviterName } = invitation;
  const button = (action: TeamInvitationAction, label: string, progress: string) => (
    <Button
      aria-disabled={pending !== null || undefined}
      aria-label={pending === action ? undefined : `${label}: ${teamName}`}
      className="flex-1 sm:flex-none"
      onClick={() => void answer(action)}
      size="lg"
      type="button"
      variant={action === "accept" ? "solid" : "outline"}
    >
      {pending === action ? <ActionProgress label={progress} /> : label}
    </Button>
  );

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0 wrap-anywhere">
        <p className="font-medium">{teamName}</p>
        <p className="text-sm text-muted-foreground">
          {inviterName ? <>Davet eden: {inviterName}<br /></> : null}
          Son gün: {lastDayOf(invitation)}
        </p>
        {failed ? <p className="mt-1 text-sm text-destructive" role="alert">{failedCopy[failed]}</p> : null}
      </div>
      {outcome ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <p className="outline-hidden" ref={outcomeRef} tabIndex={-1}>{outcomeCopy[outcome]}</p>
          {outcome === "accepted" ? <Link className="text-primary underline underline-offset-2" href="/permissions">Yetkilerin</Link> : null}
        </div>
      ) : (
        <div className="flex shrink-0 gap-2">
          {button("decline", "Reddet", "Reddediliyor")}
          {button("accept", "Katıl", "Katılıyorsun")}
        </div>
      )}
    </li>
  );
}

/** The person's waiting invitations. An ended one stays in the list with its answer until the page is left. */
export function TeamInvitations({ initial, csrfToken }: { initial: TeamInvitation[]; csrfToken: string }) {
  // Kept from the first render: the refresh after an answer brings a list without the row that says it.
  const [items] = useState(initial);
  if (items.length === 0) {
    // Core matches the addresses on /email alone (core docs/team-invitations.md, "Proven addresses").
    return (
      <EmptyState
        action={<Button render={<Link href="/email" />} size="lg" variant="outline">E-posta adreslerin</Button>}
        detail="Davet başka bir adresine geldiyse onu kişisel e-postan olarak ekle."
        icon={MailOpen}
        title="Bekleyen davetin yok"
      />
    );
  }
  return (
    <SettingsList label="Ekip davetleri">
      {items.map((invitation) => <InvitationRow csrfToken={csrfToken} invitation={invitation} key={invitation.id} />)}
    </SettingsList>
  );
}

/**
 * The overview's word that invitations wait, read after the page is shown;
 * anything but a clean answer above zero shows nothing. It is the only link
 * to the page: with invitations off in core nothing on Account Center names them.
 */
export function HomeTeamInvitations() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(ROUTE, { cache: "no-store", credentials: "same-origin" });
        if (!response.ok) return;
        const body = await responseJson(response);
        const count = isObject(body) ? body.waiting : null;
        if (active && typeof count === "number" && Number.isSafeInteger(count) && count > 0) setWaiting(count);
      } catch {
        // The page works without it.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (waiting === 0) return null;
  return (
    <Notice
      action={<Button className="mt-1" render={<Link href={TEAM_INVITATIONS_PATH} />} size="lg" variant="solid">Davetleri gör</Button>}
      className="rounded-xl p-4"
      icon={Users}
      tone="info"
    >
      {waiting} ekip davetin var.
    </Notice>
  );
}

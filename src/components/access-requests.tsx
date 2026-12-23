"use client";

import { Clock, CornerDownRight, UserPlus, Users } from "lucide-react";
import { Button, DialogFooter, Field, Notice, Textarea } from "@skylab-kulubu/skylcn-ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { FeedbackAlert, loginPath, PageNotice } from "@/components/security-shared";
import type { Feedback } from "@/components/security-shared";
import { DangerTextButton, SettingsGroup, SettingsList, SettingsRow } from "@/components/settings";
import { TaskBody, TaskDetails, TaskDialog, taskFormClass } from "@/components/task-dialog";
import { ActionProgress } from "@/components/ui-states";
import { clearDraft, readDraft, saveDraft } from "@/lib/access-request-draft";
import { JUSTIFICATION_MAX_LENGTH } from "@/lib/access-requests";
import type { AccessRequest, AccessRequestsPayload, AccessRequestStatus, AccessRequestTarget } from "@/lib/access-requests";
import { reloadPage } from "@/lib/reload-page";
import { detailOf, responseJson, securityRequest } from "@/lib/security-client";
import type { SecurityRequest } from "@/lib/security-client";
import { dayOf } from "@/lib/team-invitations";

const ROUTE = "/api/account/access-requests";
const PAGE = "/permissions";

const LATER = "Biraz sonra yeniden dene.";

const statusCopy: Record<AccessRequestStatus, string> = {
  pending: "Bekliyor",
  approved: "Onaylandı",
  denied: "Reddedildi",
  expired: "Süresi doldu",
  cancelled: "Geri çekildi",
  void: "Geçersiz",
};

/** `off`: core serves no access requests, so nothing here names them. */
type Data =
  | { status: "loading" }
  | { status: "off" }
  | { status: "problem"; detail: string }
  | { status: "ready"; value: AccessRequestsPayload };

/** `text`: what the person wrote and could not send, to copy. */
type Done = { tone: "positive" | "neutral"; title: string; text?: string };

type View =
  | { kind: "choose"; from?: string }
  | { kind: "ask"; target: AccessRequestTarget }
  | { kind: "request"; request: AccessRequest };

const quiet = (text: string) => <span className="text-sm text-muted-foreground">{text}</span>;

const againFrom = (day: string) => `Yeniden talep için: ${dayOf(day)}`;

/**
 * Why a kept form does not open again. A request that waits may be this very
 * one, its answer lost with the session, so only a text that was not sent is shown.
 */
function unopened(target: AccessRequestTarget | undefined, text: string): Done {
  if (target?.state === "pending") return { tone: "neutral", title: "Bu ekibe katılma talebin zaten bekliyor." };
  if (target?.state === "member") return { tone: "neutral", title: "Bu ekibin zaten üyesisin." };
  if (target?.state === "requestable" && target.requestableFrom) return { tone: "neutral", title: againFrom(target.requestableFrom), text };
  return { tone: "neutral", title: "Bu ekip artık katılma talebi almıyor.", text };
}

/** A Sub-team's arrow, one step further in for each Team above it. */
const indents = ["", "ml-3", "ml-8", "ml-13"] as const;

/** The Teams as an indented list; only one that takes a request now is a button. `from` is the one the person came back from. */
function TargetList({ targets, from, onChoose }: { targets: AccessRequestTarget[]; from?: string; onChoose: (target: AccessRequestTarget) => void }) {
  const fromRef = useRef<HTMLButtonElement>(null);
  useEffect(() => fromRef.current?.focus(), []);
  return (
    <SettingsList label="Ekipler">
      {targets.map((target) => {
        const { groupId, name, depth, state, requestableFrom } = target;
        return (
          <SettingsRow
            badge={state === "member" ? quiet("Üyesin") : state === "pending" ? quiet("Talep bekliyor") : undefined}
            buttonRef={groupId === from ? fromRef : undefined}
            detail={requestableFrom ? againFrom(requestableFrom) : undefined}
            icon={depth > 0
              ? <CornerDownRight aria-hidden="true" className={indents[Math.min(depth, indents.length - 1)]} />
              : <Users aria-hidden="true" />}
            key={groupId}
            onPress={state === "requestable" && !requestableFrom ? () => onChoose(target) : undefined}
            title={name}
          />
        );
      })}
    </SettingsList>
  );
}

/**
 * The person's requests to join a Team, and asking for one: a Team from the
 * list, an optional justification, and taking a waiting request back. The list
 * is core's, read after the page is shown and again after every change. The
 * page above works without it, so nothing is drawn while it loads. A form left
 * by a session that ended opens again as it was (`access-request-draft.ts`).
 */
export function AccessRequests() {
  const router = useRouter();
  const formTitleId = useId();
  const [data, setData] = useState<Data>({ status: "loading" });
  const [view, setView] = useState<View | null>(null);
  const [justification, setJustification] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const loaded = useRef(false);
  /** Whose list this page shows; another tab may sign somebody else in. */
  const shown = useRef<string | null>(null);
  // Two presses in one frame, before the button is drawn as busy, send one change.
  const sending = useRef(false);
  /** The row the dialog was opened from; the focus goes back to it. */
  const trigger = useRef<HTMLElement | null>(null);
  const joinRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(ROUTE, { cache: "no-store", credentials: "same-origin" });
      if (response.status === 401) {
        router.replace(loginPath(PAGE));
        return;
      }
      if (response.status === 404) {
        setData({ status: "off" });
        return;
      }
      const body = await responseJson(response);
      if (!response.ok || body === null) {
        setData({ status: "problem", detail: detailOf(body, LATER) });
        return;
      }
      const value = body as AccessRequestsPayload;
      if (shown.current !== null && shown.current !== value.person) {
        setView(null);
        clearDraft();
        reloadPage();
        return;
      }
      setData({ status: "ready", value });
      if (shown.current !== null) return;
      shown.current = value.person;
      const draft = readDraft(value.person);
      if (!draft) return;
      const target = value.targets.find(({ groupId }) => groupId === draft.groupId);
      if (target?.state !== "requestable" || target.requestableFrom) {
        clearDraft();
        setDone(unopened(target, draft.justification));
        return;
      }
      setJustification(draft.justification);
      setView({ kind: "ask", target });
    } catch {
      setData({ status: "problem", detail: LATER });
    }
  }, [router]);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void load();
  }, [load]);

  // The dialog has closed over it by now; a sentence about the change takes the focus.
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  const person = data.status === "ready" ? data.value.person : null;
  useEffect(() => {
    if (view?.kind !== "ask" || person === null) return;
    const keep = () => saveDraft(person, { groupId: view.target.groupId, justification });
    keep();
    // Its time counts from leaving, however long the form stood open.
    window.addEventListener("pagehide", keep);
    return () => window.removeEventListener("pagehide", keep);
  }, [view, person, justification]);

  // Leaving with the browser's Back is giving up; the login a session's end leads to is no history move.
  const working = view !== null;
  useEffect(() => {
    if (!working) return;
    window.addEventListener("popstate", clearDraft);
    return () => window.removeEventListener("popstate", clearDraft);
  }, [working]);

  function open(next: View, from: HTMLElement) {
    trigger.current = from;
    setDone(null);
    setFeedback(null);
    setJustification("");
    setView(next);
  }

  function close() {
    clearDraft();
    setView(null);
    queueMicrotask(() => {
      // A form that opened by itself after the login has no row it came from.
      const from = [trigger.current, joinRef.current].find((row) => row?.isConnected);
      if (from) {
        from.focus();
        return;
      }
      const heading = document.querySelector<HTMLElement>("main h1");
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus();
    });
  }

  function choose(target: AccessRequestTarget) {
    setFeedback(null);
    setView({ kind: "ask", target });
  }

  async function send(change: Omit<SecurityRequest, "csrfToken">, success: string, failure: string) {
    if (sending.current || data.status !== "ready") return;
    sending.current = true;
    setPending(true);
    setFeedback(null);
    try {
      const response = await securityRequest({ ...change, csrfToken: data.value.csrfToken });
      if (response.status === 401) {
        router.replace(loginPath(PAGE));
        return;
      }
      const body = response.ok ? null : await responseJson(response);
      // Decided, expired or taken back elsewhere while this page was open.
      const over = change.method === "DELETE" && (response.status === 404 || response.status === 409);
      if (response.ok || over) {
        clearDraft();
        setView(null);
        setDone(over ? { tone: "neutral", title: detailOf(body, failure) } : { tone: "positive", title: success });
        await load();
        return;
      }
      setFeedback({ tone: response.status >= 500 ? "warning" : "danger", detail: `${failure} ${detailOf(body, LATER)}` });
      // Core refused what this list allowed, so the list is behind.
      if (response.status < 500) await load();
    } catch {
      setFeedback({ tone: "warning", detail: `${failure} ${LATER}` });
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  function ask(event: FormEvent, target: AccessRequestTarget) {
    event.preventDefault();
    const why = justification.trim();
    void send(
      { method: "POST", path: ROUTE, body: { groupId: target.groupId, ...(why ? { justification: why } : {}) } },
      `Talebin gönderildi: ${target.name}`,
      "Talep gönderilemedi.",
    );
  }

  if (data.status === "loading" || data.status === "off") return null;
  const notice = done ? (
    <PageNotice
      detail={done.text ? <span className="whitespace-pre-wrap">{done.text}</span> : undefined}
      ref={doneRef}
      title={done.title}
      tone={done.tone}
    />
  ) : null;
  if (data.status === "problem") {
    return (
      <>
        {notice}
        <SettingsGroup bare title="Ekip taleplerim">
          <Notice
            action={<Button onClick={() => void load()} size="sm" type="button" variant="link">Yeniden dene</Button>}
            title="Ekip talepleri yüklenemedi"
            tone="warning"
          >
            {data.detail}
          </Notice>
        </SettingsGroup>
      </>
    );
  }

  const { targets, requests } = data.value;
  if (targets.length === 0 && requests.length === 0) return notice;
  return (
    <>
      {notice}
      <SettingsGroup title={requests.length > 0 ? "Ekip taleplerim" : undefined}>
        {requests.map((request) => (
          <SettingsRow
            badge={quiet(statusCopy[request.status])}
            detail={`Talep: ${dayOf(request.createdAt)}`}
            icon={<Clock aria-hidden="true" />}
            key={request.id}
            onPress={request.status === "pending" ? (event) => open({ kind: "request", request }, event.currentTarget) : undefined}
            title={request.teamName}
          />
        ))}
        {targets.length > 0 ? (
          <SettingsRow
            buttonRef={joinRef}
            icon={<UserPlus aria-hidden="true" />}
            onPress={(event) => open({ kind: "choose" }, event.currentTarget)}
            title="Ekibe katıl"
            tone="action"
          />
        ) : null}
      </SettingsGroup>

      {view?.kind === "choose" ? (
        <TaskDialog key="choose" onDismiss={close} title="Ekibe katıl">
          <TaskBody><TargetList from={view.from} onChoose={choose} targets={targets} /></TaskBody>
        </TaskDialog>
      ) : null}

      {view?.kind === "ask" ? (
        <TaskDialog key="ask" onDismiss={close} pending={pending} title={view.target.name} titleId={formTitleId}>
          <form aria-labelledby={formTitleId} className={taskFormClass} noValidate onSubmit={(event) => ask(event, view.target)}>
            <TaskBody>
              <FeedbackAlert feedback={feedback} />
              <Field description="Ekibi yönetenler, kulüp kurulları ve sistem yöneticileri görür. Talep sonuçlanınca silinir." label="Neden katılmak istiyorsun? (isteğe bağlı)">
                <Textarea
                  autoFocus
                  disabled={pending}
                  maxLength={JUSTIFICATION_MAX_LENGTH}
                  name="justification"
                  onChange={(event) => setJustification(event.target.value)}
                  rows={4}
                  showCount
                  value={justification}
                />
              </Field>
            </TaskBody>
            <DialogFooter>
              <Button disabled={pending} onClick={() => setView({ kind: "choose", from: view.target.groupId })} size="lg" type="button" variant="ghost">
                Geri
              </Button>
              <Button disabled={pending} size="lg" type="submit" variant="solid">
                {pending ? <ActionProgress label="Gönderiliyor" /> : "Katılmak istiyorum"}
              </Button>
            </DialogFooter>
          </form>
        </TaskDialog>
      ) : null}

      {view?.kind === "request" ? (
        <TaskDialog key="request" onDismiss={close} pending={pending} title={view.request.teamName}>
          <TaskBody>
            <FeedbackAlert feedback={feedback} />
            <TaskDetails
              items={[
                { label: "Durum", value: statusCopy[view.request.status] },
                { label: "Talep", value: dayOf(view.request.createdAt) },
                { label: "Son gün", value: dayOf(view.request.expiresAt) },
              ]}
            />
            {view.request.justification
              ? <p className="text-sm wrap-anywhere whitespace-pre-wrap">{view.request.justification}</p>
              : null}
          </TaskBody>
          <DialogFooter>
            <DangerTextButton
              disabled={pending}
              onClick={() => void send(
                { method: "DELETE", path: `${ROUTE}/${view.request.id}` },
                `Talep geri çekildi: ${view.request.teamName}`,
                "Talep geri çekilemedi.",
              )}
              type="button"
            >
              {pending ? <ActionProgress label="Geri çekiliyor" /> : "Talebi geri çek"}
            </DangerTextButton>
          </DialogFooter>
        </TaskDialog>
      ) : null}
    </>
  );
}

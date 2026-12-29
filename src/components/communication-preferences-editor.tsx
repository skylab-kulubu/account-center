"use client";

import { BellOff, CornerDownRight, EyeOff, RotateCcw, UserMinus } from "lucide-react";
import { Button, cn, Combobox, ControlSizeProvider, Notice, Switch } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { SettingsGroup, SettingsToggle } from "@/components/settings";
import {
  ACCOUNT_KINDS,
  accountCategory,
  categoryGroupId,
  clubCategory,
  MASTER_CATEGORY,
  NEWS_KINDS,
  parseAccountCells,
  parseCommunicationPreferencesView,
  PHONE_CHANNEL,
  preferencesLoginHref,
  TEAM_WORK_KIND,
  teamCategory,
} from "@/lib/communication-preferences";
import type {
  AccountKind,
  CommunicationPreferencesView,
  KindCells,
  NewsKind,
  PhonePreferenceChange,
  PreferenceCell,
  PreferenceChange,
  PreferenceTeamRow,
} from "@/lib/communication-preferences";

type SafeProblem = { title: string; detail: string; status: number };

type Feedback =
  | { tone: "success"; message: string }
  | { tone: "danger"; problem: SafeProblem };

const ROUTE = "/api/account/communication-preferences";

const kindLabels: Readonly<Record<NewsKind, string>> = { duyuru: "Duyurular", haber: "Haberler" };
const TEAM_WORK_LABEL = "Ekip çalışması";
const accountLabels: Readonly<Record<AccountKind, string>> = { membership: "Üyelik ve yetki", security: "Hesap güvenliği" };
const PHONE_LABEL = "Telefon";

const networkProblem: SafeProblem = {
  title: "Bağlantı kurulamadı",
  detail: "İnternet bağlantını kontrol edip yeniden dene.",
  status: 0,
};

const fallbackProblem: SafeProblem = {
  title: "Tercih kaydedilemedi",
  detail: "Biraz sonra yeniden dene.",
  status: 500,
};

const contractProblem: SafeProblem = {
  title: "Tercih kaydedilemedi",
  detail: "Sayfayı yenile.",
  status: 502,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only bounded `title`/`detail` text reaches the DOM; anything else falls back. */
function parseProblem(value: unknown, status: number): SafeProblem {
  if (!isObject(value)) return { ...fallbackProblem, status };
  return {
    title: typeof value.title === "string" && value.title.length <= 160 ? value.title : fallbackProblem.title,
    detail: typeof value.detail === "string" && value.detail.length <= 512 ? value.detail : fallbackProblem.detail,
    status,
  };
}

type FlatRow = { row: PreferenceTeamRow; depth: number; topLevel: boolean };

function flatten(rows: readonly PreferenceTeamRow[]): FlatRow[] {
  const out: FlatRow[] = [];
  const walk = (row: PreferenceTeamRow, depth: number) => {
    out.push({ row, depth, topLevel: depth === 0 });
    for (const child of row.children) walk(child, depth + 1);
  };
  for (const row of rows) walk(row, 0);
  return out;
}

/** The teams core gives a work switch for. */
function teamWorkRows(view: CommunicationPreferencesView) {
  return flatten(view.teams).flatMap(({ row }) => {
    const cell = row.kinds[TEAM_WORK_KIND];
    return cell ? [{ row, cell }] : [];
  });
}

function teamNames(view: CommunicationPreferencesView) {
  const names = new Map<string, string>();
  for (const { row } of flatten([...view.teams, ...view.following])) {
    if (!row.hidden) names.set(row.groupId, row.code || row.displayName);
  }
  for (const team of view.followable) names.set(team.groupId, team.code || team.displayName);
  return names;
}

/** The phone's master switch is off: a choice says on and nothing goes. Core gives it only through `effective`. */
function phoneMuted(view: CommunicationPreferencesView) {
  if (!view.account) return false;
  // The account's cells come with every answer, the teams' not with a partial one.
  const account = Object.values(view.account).filter((cell) => cell.enabled);
  const cells = account.length ? account : teamWorkRows(view).map(({ row }) => row.workPhone);
  return cells.some((cell) => cell?.enabled && !cell.effective);
}

/** Core's answer over the screen in hand: a partial one holds the account's phone switches alone. */
function nextView(view: CommunicationPreferencesView, preferences: unknown): CommunicationPreferencesView | null {
  if (!isObject(preferences) || preferences.partial !== true) return parseCommunicationPreferencesView(preferences);
  const account = parseAccountCells(preferences.account);
  return account ? { ...view, account } : null;
}

/** Every explicit choice in a followed tree, so unfollowing leaves nothing of it behind ("kaldırmak açık ayarı siler"). */
function forgetTree(row: PreferenceTeamRow): PreferenceChange[] {
  const changes: PreferenceChange[] = [];
  for (const { row: item } of flatten([row])) {
    for (const kind of NEWS_KINDS) {
      if (item === row || item.kinds[kind].explicit !== null) {
        changes.push({ category: teamCategory(item.groupId, kind), enabled: null });
      }
    }
  }
  return changes;
}

function rowLabel(row: PreferenceTeamRow) {
  return row.hidden ? row.displayName : row.code || row.displayName;
}

function isTeamWork(category: string) {
  return category.endsWith(`:${TEAM_WORK_KIND}`);
}

/** The row the mail's link names: `master`, `club`, a Group id or, for a team's work, its category. */
function focusKey(category: string | null) {
  if (!category) return null;
  if (category === MASTER_CATEGORY) return "master";
  if (isTeamWork(category)) return category;
  if (category.startsWith("club:")) return "club";
  return categoryGroupId(category);
}

function focusLabel(category: string, view: CommunicationPreferencesView, names: Map<string, string>) {
  if (category === MASTER_CATEGORY) return "Duyuru ve haber e-postaları";
  const groupId = categoryGroupId(category);
  if (isTeamWork(category)) {
    const team = teamWorkRows(view).find(({ row }) => row.groupId === groupId);
    return team ? `${rowLabel(team.row)} · ${TEAM_WORK_LABEL}` : null;
  }
  const kind = category.endsWith(":haber") ? "haber" : "duyuru";
  const source = groupId === null ? "Kulüp geneli" : names.get(groupId);
  if (groupId !== null && !source) {
    const hidden = flatten(view.following).some(({ row }) => row.groupId === groupId && row.hidden);
    return hidden ? `Gizli ekip · ${kindLabels[kind]}` : null;
  }
  return `${source} · ${kindLabels[kind]}`;
}

function CellNote({ id, cell, names }: { id: string; cell: PreferenceCell; names: Map<string, string> }) {
  if (!cell.from) return null;
  const from = names.get(cell.from);
  // One text node for screen readers: a visually hidden part inside the visible note would read as "üst ekipten : X".
  return (
    <>
      <small aria-hidden="true" className="preferences-cell__note">üst ekipten</small>
      <span className="sr-only" id={id}>{from ? `üst ekipten: ${from}` : "üst ekipten"}</span>
    </>
  );
}

type RowProps = {
  label: string;
  hint?: string;
  depth: number;
  kinds: KindCells;
  category: (kind: NewsKind) => string;
  names: Map<string, string>;
  focused: boolean;
  disabled: boolean;
  hidden?: boolean;
  /** `reset` shows only while the row holds a choice of its own. */
  action: "reset" | "unfollow" | "remove";
  onAction: () => void;
  onToggle: (category: string, label: string, enabled: boolean) => void;
  focusRef?: React.Ref<HTMLTableRowElement>;
};

const actionCopy = {
  reset: { icon: RotateCcw, text: "Varsayılana dön" },
  unfollow: { icon: UserMinus, text: "Takibi bırak" },
  remove: { icon: UserMinus, text: "Kaldır" },
} as const;

function PreferenceRow({ label, hint, depth, kinds, category, names, focused, disabled, hidden, action, onAction, onToggle, focusRef }: RowProps) {
  const id = useId();
  const showAction = action !== "reset" || NEWS_KINDS.some((kind) => kinds[kind].explicit !== null);
  const { icon: ActionIcon, text: actionText } = actionCopy[action];
  return (
    <tr className="preferences-row" data-depth={Math.min(depth, 5)} data-focused={focused || undefined} ref={focusRef}>
      <th scope="row">
        <span className="preferences-row__source">
          {depth > 0 ? <CornerDownRight aria-hidden="true" className="preferences-row__branch" size={14} /> : null}
          {hidden ? <EyeOff aria-hidden="true" className="preferences-row__branch" size={14} /> : null}
          <span className="preferences-row__copy">
            <strong>{label}</strong>
            {hint ? <small>{hint}</small> : null}
          </span>
        </span>
      </th>
      {NEWS_KINDS.map((kind) => {
        const cell = kinds[kind];
        const noteId = `${id}-${kind}`;
        const switchLabel = `${label} · ${kindLabels[kind]}`;
        return (
          <td key={kind}>
            <span className="preferences-cell">
              <Switch
                aria-describedby={cell.from ? noteId : undefined}
                aria-label={switchLabel}
                checked={cell.enabled}
                disabled={disabled || hidden}
                onCheckedChange={(checked) => onToggle(category(kind), switchLabel, checked)}
              />
              <CellNote cell={cell} id={noteId} names={names} />
            </span>
          </td>
        );
      })}
      {/* Its own column, so a screen reader reading the row header in each cell does not read the button too. */}
      <td className="preferences-row__action">
        {showAction ? (
          <Button
            aria-label={`${actionText}: ${label}`}
            disabled={disabled}
            onClick={onAction}
            size="sm"
            title={actionText}
            type="button"
            variant="ghost"
          >
            <ActionIcon aria-hidden="true" />
            <span className="preferences-row__action-text">{actionText}</span>
          </Button>
        ) : null}
      </td>
    </tr>
  );
}

type TeamRowsProps = {
  rows: readonly PreferenceTeamRow[];
  followed: boolean;
  focusKey: string | null;
  focusRef: React.Ref<HTMLTableRowElement>;
  names: Map<string, string>;
  disabled: boolean;
  onToggle: RowProps["onToggle"];
  onReset: (label: string, kinds: KindCells, category: (kind: NewsKind) => string) => void;
  onUnfollow: (row: PreferenceTeamRow) => void;
};

/** A team tree as indented rows; a followed tree's top row is where it is unfollowed. */
function TeamRows({ rows, followed, focusKey: key, focusRef, names, disabled, onToggle, onReset, onUnfollow }: TeamRowsProps) {
  return flatten(rows).map(({ row, depth, topLevel }) => {
    const label = rowLabel(row);
    const category = (kind: NewsKind) => teamCategory(row.groupId, kind);
    const unfollows = followed && topLevel;
    return (
      <PreferenceRow
        action={unfollows ? (row.hidden ? "remove" : "unfollow") : "reset"}
        category={category}
        depth={depth}
        disabled={disabled}
        focusRef={key === row.groupId ? focusRef : undefined}
        focused={key === row.groupId}
        hidden={row.hidden}
        hint={row.hidden
          ? "Artık görünmüyor; yalnız kaldırılabilir."
          : rowHint(row)}
        key={row.groupId}
        kinds={row.kinds}
        label={label}
        names={names}
        onAction={unfollows ? () => onUnfollow(row) : () => onReset(label, row.kinds, category)}
        onToggle={onToggle}
      />
    );
  });
}

/** The full name under a team's code, when it says more. */
function rowHint(row: PreferenceTeamRow) {
  return row.code && row.code !== row.displayName ? row.displayName : undefined;
}

/** Kaynak, Duyurular, Haberler and the row's action. */
const TABLE_COLUMNS = 4;

function GroupHeading({ children }: { children: React.ReactNode }) {
  return (
    <tr className="preferences-group">
      <th colSpan={TABLE_COLUMNS} scope="rowgroup">{children}</th>
    </tr>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <tr className="preferences-empty">
      <td colSpan={TABLE_COLUMNS}>{children}</td>
    </tr>
  );
}

/**
 * The "İletişim tercihleri" editor (core
 * `docs/communication-preferences.md`): the master switch, the club-wide
 * row, the person's teams as a tree and the teams they follow, each with a
 * Duyurular and a Haberler switch on the e-mail channel, and the work
 * e-mails of the person's own teams, which stand apart because the master
 * switch leaves them alone. While core has the phone switches on, those teams
 * get a Telefon column and the person's own account two phone rows. Every change is
 * written at once and the screen core answers replaces the local one, so
 * inherited values ("üst ekipten") and the master switch's dimming always
 * show what core will send.
 */
export function CommunicationPreferencesEditor({
  initial,
  csrfToken,
  focusCategory,
}: {
  initial: CommunicationPreferencesView;
  csrfToken: string;
  focusCategory: string | null;
}) {
  const [view, setView] = useState(initial);
  const [pending, setPending] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [followChoice, setFollowChoice] = useState<string | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const focusedRow = useRef<HTMLTableRowElement>(null);
  const focusedMaster = useRef<HTMLDivElement>(null);
  const focusedWork = useRef<HTMLLIElement & HTMLTableRowElement>(null);
  const moveFocusToFeedback = useRef(false);

  const names = useMemo(() => teamNames(view), [view]);
  const key = focusKey(focusCategory);
  const focusText = focusCategory ? focusLabel(focusCategory, view, names) : null;
  const masterOn = view.master.enabled;
  const teamWork = teamWorkRows(view);
  const workOnPhone = teamWork.some(({ row }) => row.workPhone);
  const mutedId = useId();
  const phoneNote = phoneMuted(view) ? mutedId : undefined;

  useEffect(() => {
    if (!key) return;
    const target = key === "master" ? focusedMaster.current : focusedRow.current ?? focusedWork.current;
    target?.scrollIntoView({ block: "center" });
  }, [key]);

  useEffect(() => {
    if (!moveFocusToFeedback.current || pending) return;
    moveFocusToFeedback.current = false;
    feedbackRef.current?.focus();
  }, [feedback, pending]);

  /** Writes the changes and shows core's new screen; `true` when they were saved. */
  async function apply(items: PreferenceChange[] | PhonePreferenceChange[], success: string, opts: { focusFeedback?: boolean } = {}) {
    if (pending) return false;
    setPending(items[0]?.category ?? "pending");
    setFeedback(null);
    moveFocusToFeedback.current = opts.focusFeedback === true;
    try {
      let response: Response;
      try {
        response = await fetch(ROUTE, {
          method: "PUT",
          cache: "no-store",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify({ items }),
        });
      } catch {
        setFeedback({ tone: "danger", problem: networkProblem });
        return false;
      }
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        // Handled below as a contract or fallback problem.
      }
      if (!response.ok) {
        moveFocusToFeedback.current = true;
        setFeedback({ tone: "danger", problem: parseProblem(body, response.status) });
        return false;
      }
      const next = isObject(body) ? nextView(view, body.preferences) : null;
      if (!next) {
        moveFocusToFeedback.current = true;
        setFeedback({ tone: "danger", problem: contractProblem });
        return false;
      }
      setView(next);
      setFeedback({ tone: "success", message: success });
      return true;
    } finally {
      setPending(null);
    }
  }

  const toggle = (category: string, label: string, enabled: boolean) =>
    void apply([{ category, enabled }], `${label} ${enabled ? "açıldı" : "kapatıldı"}.`);

  const togglePhone = (category: string, label: string, enabled: boolean) =>
    void apply([{ category, channel: PHONE_CHANNEL, enabled }], `${label} ${enabled ? "açıldı" : "kapatıldı"}.`);

  const reset = (label: string, kinds: KindCells, category: (kind: NewsKind) => string) =>
    void apply(
      NEWS_KINDS.filter((kind) => kinds[kind].explicit !== null).map((kind) => ({ category: category(kind), enabled: null })),
      `${label} varsayılana döndü.`,
    );

  const follow = () => {
    const team = view.followable.find(({ groupId }) => groupId === followChoice);
    if (!team) return;
    void apply(
      NEWS_KINDS.map((kind) => ({ category: teamCategory(team.groupId, kind), enabled: true })),
      `${team.code || team.displayName} takip ediliyor.`,
      { focusFeedback: true },
    ).then((saved) => {
      if (saved) setFollowChoice(null);
    });
  };

  const unfollow = (row: PreferenceTeamRow) =>
    void apply(
      forgetTree(row),
      row.hidden ? "Gizli ekip kaldırıldı." : `${rowLabel(row)} takip edilmiyor.`,
      { focusFeedback: true },
    );

  const busy = pending !== null;

  return (
    <>
      <div>
      <div className="preferences-feedback outline-hidden *:data-[slot=notice]:mb-3" ref={feedbackRef} tabIndex={-1}>
        {/* In the DOM from the start, so a screen reader announces what is put in it; the Notice gives up its own role. */}
        <div aria-atomic="true" className="preferences-feedback__live *:mb-3" role="status">
          {feedback?.tone === "success" ? <Notice role={undefined} tone="success">{feedback.message}</Notice> : null}
        </div>
        {feedback?.tone === "danger" ? (
          <Notice
            action={feedback.problem.status === 401 ? (
              <Button render={<Link href={preferencesLoginHref(focusCategory)} />} size="sm" variant="link">Yeniden giriş yap</Button>
            ) : undefined}
            title={feedback.problem.title}
            tone="danger"
          >
            {feedback.problem.detail}
          </Notice>
        ) : null}
        {!feedback && focusText ? (
          <Notice>E-postandaki tercih: “{focusText}”</Notice>
        ) : null}
      </div>

      <div ref={focusedMaster}>
        <SettingsToggle
          aria-label="Duyuru ve haber e-postaları"
          checked={masterOn}
          className={cn(key === "master" && "border-primary")}
          disabled={busy}
          onCheckedChange={(checked) => toggle(MASTER_CATEGORY, "Duyuru ve haber e-postaları", checked)}
          title="Duyuru ve haber e-postaları"
        />
      </div>
      </div>

      <SettingsGroup bare>
        {!masterOn ? (
          <Notice className="mb-3" icon={BellOff} tone="warning">
            Duyurular ve haberler kapalı; seçimlerin korunur.
          </Notice>
        ) : null}
        <div className="overflow-hidden rounded-xl border border-border bg-popover" data-dimmed={!masterOn || undefined}>
          <table aria-busy={busy || undefined} className="preferences-table">
            <caption className="sr-only">Duyuru ve haber e-postası tercihleri</caption>
            <thead>
              <tr>
                <th scope="col">Kaynak</th>
                <th scope="col">Duyurular</th>
                <th scope="col">Haberler</th>
                <th className="preferences-table__action" scope="col"><span className="sr-only">İşlem</span></th>
              </tr>
            </thead>
            <tbody>
              <PreferenceRow
                action="reset"
                category={clubCategory}
                depth={0}
                disabled={busy}
                focusRef={key === "club" ? focusedRow : undefined}
                focused={key === "club"}
                hint="Kayıtlı herkese gidenler"
                kinds={view.club}
                label="Kulüp geneli"
                names={names}
                onAction={() => reset("Kulüp geneli", view.club, clubCategory)}
                onToggle={toggle}
              />
            </tbody>
            <tbody>
              <GroupHeading>Ekiplerim</GroupHeading>
              {view.teams.length ? (
                <TeamRows
                  disabled={busy}
                  focusKey={key}
                  focusRef={focusedRow}
                  names={names}
                  onReset={reset}
                  onToggle={toggle}
                  onUnfollow={unfollow}
                  followed={false}
                  rows={view.teams}
                />
              ) : <EmptyRow>Ekibin yok.</EmptyRow>}
            </tbody>
            <tbody>
              <GroupHeading>Takip ettiğim ekipler</GroupHeading>
              {view.following.length ? (
                <TeamRows
                  disabled={busy}
                  focusKey={key}
                  focusRef={focusedRow}
                  names={names}
                  onReset={reset}
                  onToggle={toggle}
                  onUnfollow={unfollow}
                  followed
                  rows={view.following}
                />
              ) : <EmptyRow>Takip ettiğin ekip yok.</EmptyRow>}
            </tbody>
          </table>
        </div>
      </SettingsGroup>

      {phoneNote ? (
        <Notice className="sm:items-center [&>div]:flex-1 sm:[&>svg]:mt-0" icon={BellOff} tone="warning">
          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p id={phoneNote}>Telefon bildirimlerin tümüyle kapalı; seçimlerin korunur.</p>
            <Button
              aria-label="Telefon bildirimlerini aç"
              disabled={busy}
              onClick={() => void apply([{ category: MASTER_CATEGORY, channel: PHONE_CHANNEL, enabled: true }], "Telefon bildirimleri açıldı.", { focusFeedback: true })}
              size="sm"
              type="button"
              variant="outline"
            >
              Aç
            </Button>
          </div>
        </Notice>
      ) : null}

      {workOnPhone ? (
        <SettingsGroup bare footer="Görev bildirimleri" title={TEAM_WORK_LABEL}>
          <div className="overflow-hidden rounded-xl border border-border bg-popover">
            <table aria-busy={busy || undefined} className="preferences-table">
              <caption className="sr-only">Ekip çalışması tercihleri</caption>
              <thead>
                <tr>
                  <th scope="col">Ekip</th>
                  <th scope="col">E-posta</th>
                  <th scope="col">{PHONE_LABEL}</th>
                </tr>
              </thead>
              <tbody>
                {teamWork.map(({ row, cell }) => {
                  const category = teamCategory(row.groupId, TEAM_WORK_KIND);
                  const label = `${rowLabel(row)} · ${TEAM_WORK_LABEL}`;
                  const hint = rowHint(row);
                  return (
                    <tr
                      className="preferences-row"
                      data-focused={key === category || undefined}
                      key={row.groupId}
                      ref={key === category ? focusedWork : undefined}
                    >
                      <th scope="row">
                        <span className="preferences-row__copy">
                          <strong>{rowLabel(row)}</strong>
                          {hint ? <small>{hint}</small> : null}
                        </span>
                      </th>
                      <td>
                        <span className="preferences-cell">
                          <Switch
                            aria-label={`${label} · E-posta`}
                            checked={cell.enabled}
                            disabled={busy}
                            onCheckedChange={(checked) => toggle(category, `${label} · E-posta`, checked)}
                          />
                        </span>
                      </td>
                      <td>
                        {row.workPhone ? (
                          <span className="preferences-cell">
                            <Switch
                              aria-describedby={phoneNote}
                              aria-label={`${label} · ${PHONE_LABEL}`}
                              checked={row.workPhone.enabled}
                              disabled={busy}
                              onCheckedChange={(checked) => togglePhone(category, `${label} · ${PHONE_LABEL}`, checked)}
                            />
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SettingsGroup>
      ) : teamWork.length ? (
        <SettingsGroup footer="Görev e-postaları" title={TEAM_WORK_LABEL}>
          {teamWork.map(({ row, cell }) => {
            const category = teamCategory(row.groupId, TEAM_WORK_KIND);
            const label = `${rowLabel(row)} · ${TEAM_WORK_LABEL}`;
            return (
              <li key={row.groupId} ref={key === category ? focusedWork : undefined}>
                <SettingsToggle
                  aria-label={label}
                  checked={cell.enabled}
                  className={cn("rounded-none border-0", key === category && "bg-primary/10")}
                  description={rowHint(row)}
                  disabled={busy}
                  onCheckedChange={(checked) => toggle(category, label, checked)}
                  title={rowLabel(row)}
                />
              </li>
            );
          })}
        </SettingsGroup>
      ) : null}

      {view.account ? (
        <SettingsGroup title="Telefon bildirimleri">
          {ACCOUNT_KINDS.map((kind) => (
            <li key={kind}>
              <SettingsToggle
                aria-label={`${accountLabels[kind]} · ${PHONE_LABEL}`}
                checked={view.account![kind].enabled}
                className="rounded-none border-0"
                disabled={busy}
                onCheckedChange={(checked) => togglePhone(accountCategory(kind), `${accountLabels[kind]} · ${PHONE_LABEL}`, checked)}
                title={accountLabels[kind]}
              />
            </li>
          ))}
        </SettingsGroup>
      ) : null}

      <SettingsGroup
        bare
        footer={view.followable.length ? "Yalnız herkese ya da bütün kayıtlı kişilere açık duyurular gelir." : undefined}
        title="Ekip takip et"
      >
        {view.followable.length ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <ControlSizeProvider size="lg">
              <Combobox
                aria-label="Takip edilecek ekip"
                className="flex-1 bg-popover"
                disabled={busy}
                emptyText="Ekip bulunamadı."
                items={view.followable.map((team) => ({
                  value: team.groupId,
                  label: team.code && team.code !== team.displayName ? `${team.code} · ${team.displayName}` : team.displayName,
                }))}
                onValueChange={setFollowChoice}
                placeholder="Ekip ara"
                value={followChoice}
              />
            </ControlSizeProvider>
            {followChoice ? (
              <Button disabled={busy} onClick={follow} size="lg" type="button" variant="solid">
                Takip et
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="px-4 text-sm text-muted-foreground">Takip edebileceğin başka bir ekip yok.</p>
        )}
      </SettingsGroup>
    </>
  );
}

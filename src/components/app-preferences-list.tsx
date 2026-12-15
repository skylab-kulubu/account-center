"use client";

import { Button, ConfirmDialog, Notice } from "@skylab-kulubu/skylcn-ui";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DangerTextButton, SettingsGroup, SettingsRow } from "@/components/settings";
import { EmptyState } from "@/components/ui-states";
import { appPreferenceLabel } from "@/lib/app-preferences";
import type { AppPreferenceSummary } from "@/lib/app-preferences";

const ROUTE = "/api/account/app-preferences";
const RETURN_TO = "/login?returnTo=%2Fapp-preferences";

const dateFormatter = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "long",
  timeZone: "Europe/Istanbul",
});

type Target = { kind: "one"; app: string } | { kind: "all" };
type Feedback = { tone: "success" | "danger"; message: string; login?: boolean } | null;

/** A refused reset, so the dialog stays open and says why. */
class ResetFailure extends Error {
  constructor(message: string, readonly login = false) {
    super(message);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function problemTitle(response: Response) {
  try {
    const body = await response.json() as unknown;
    if (isObject(body) && typeof body.title === "string" && body.title.length <= 160) return body.title;
  } catch {
    // fall through
  }
  return "Ayarlar sıfırlanamadı. Biraz sonra yeniden dene.";
}

async function resetOne(app: string, csrfToken: string) {
  let response: Response;
  try {
    response = await fetch(`${ROUTE}/${encodeURIComponent(app)}`, {
      method: "DELETE",
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-csrf-token": csrfToken },
    });
  } catch {
    throw new ResetFailure("Bağlantı kurulamadı. Yeniden dene.");
  }
  if (response.status !== 204) throw new ResetFailure(await problemTitle(response), response.status === 401);
}

function failureText(error: unknown) {
  return error instanceof ResetFailure ? error.message : "Ayarlar sıfırlanamadı. Biraz sonra yeniden dene.";
}

/**
 * The apps that keep view settings for the person: name, key count, last
 * change and a reset. Values are never shown; Account Center never has them.
 */
export function AppPreferencesList({ initial, csrfToken }: { initial: AppPreferenceSummary[]; csrfToken: string }) {
  const [items, setItems] = useState(initial);
  const [target, setTarget] = useState<Target | null>(null);
  /** The last question asked: its words stay on the dialog while it animates out. */
  const [shown, setShown] = useState<Target | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedback && !target) feedbackRef.current?.focus();
  }, [feedback, target]);

  const open = (next: Target) => {
    setFeedback(null);
    setShown(next);
    setTarget(next);
  };

  const reset = async () => {
    if (!target) return;
    const apps = target.kind === "all" ? items.map(({ app }) => app) : [target.app];
    for (const app of apps) {
      try {
        await resetOne(app, csrfToken);
      } catch (error) {
        if (error instanceof ResetFailure && error.login) {
          setTarget(null);
          setFeedback({ tone: "danger", message: error.message, login: true });
          return;
        }
        throw error;
      }
      // Each app that answered is gone, even when a later one fails.
      setItems((current) => current.filter((item) => item.app !== app));
    }
    setFeedback({
      tone: "success",
      message: target.kind === "all" ? "Bütün uygulama ayarları sıfırlandı." : `${appPreferenceLabel(target.app)} ayarları sıfırlandı.`,
    });
  };

  const question = shown?.kind === "one"
    ? `${appPreferenceLabel(shown.app)} ayarları varsayılana dönsün mü?`
    : "Bütün uygulama ayarları varsayılana dönsün mü?";

  return (
    <>
      {feedback ? (
        <Notice
          ref={feedbackRef}
          action={feedback.login ? <Button render={<Link href={RETURN_TO} />} size="sm" variant="link">Yeniden giriş yap</Button> : undefined}
          tabIndex={-1}
          tone={feedback.tone}
        >
          {feedback.message}
        </Notice>
      ) : null}
      {items.length === 0 ? <EmptyState icon={SlidersHorizontal} title="Kayıtlı ayar yok." /> : (
        <SettingsGroup>
          {items.map((item) => (
            <SettingsRow
              detail={(
                <>
                  {item.keys} ayar · <time dateTime={item.updatedAt}>{dateFormatter.format(new Date(item.updatedAt))}</time>
                </>
              )}
              key={item.app}
              title={appPreferenceLabel(item.app)}
              trailing={(
                <DangerTextButton
                  aria-label={`${appPreferenceLabel(item.app)} ayarlarını sıfırla`}
                  className="-mr-3.5"
                  onClick={() => open({ kind: "one", app: item.app })}
                  type="button"
                >
                  Sıfırla
                </DangerTextButton>
              )}
            />
          ))}
        </SettingsGroup>
      )}
      {items.length > 1 ? (
        <SettingsGroup>
          <SettingsRow icon={<RotateCcw aria-hidden="true" />} onPress={() => open({ kind: "all" })} title="Tümünü sıfırla" tone="danger" />
        </SettingsGroup>
      ) : null}
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(next) => { if (!next) setTarget(null); }}
        title={question}
        actionLabel={shown?.kind === "all" ? "Tümünü sıfırla" : "Sıfırla"}
        stallMessage="Yanıt gelmedi. Sonucu görmek için sayfayı yenile."
        destructive
        onAction={reset}
        failureMessage={failureText}
        onLateFailure={(error) => setFeedback({ tone: "danger", message: failureText(error) })}
      />
    </>
  );
}

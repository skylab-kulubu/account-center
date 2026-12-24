"use client";

import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MembershipPaymentNote } from "@/components/membership-payment-note";
import { TaskBody, TaskDetails, TaskDialog } from "@/components/task-dialog";
import { membershipAmount, membershipReminderFrom } from "@/lib/membership";
import type { MembershipReminder } from "@/lib/membership";

async function readReminder(signal: AbortSignal): Promise<MembershipReminder | null> {
  try {
    const response = await fetch("/api/account/membership", { cache: "no-store", credentials: "same-origin", signal });
    return response.ok ? membershipReminderFrom(await response.json()) : null;
  } catch {
    return null;
  }
}

/**
 * The line over every page for a team member who has not paid this year's fee. It has no close
 * button: it goes away once the payment is recorded. Read after the page is shown, so no page
 * waits for core, and nothing is drawn on any failure. The layout stays while the person moves
 * between pages, so the strip asks again on each page once it has been shown; a person it was
 * never shown to is asked about once.
 */
export function MembershipStrip() {
  const pathname = usePathname();
  const [reminder, setReminder] = useState<MembershipReminder | null>(null);
  /** The page the dialog was opened on: moving to another page closes it. */
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const state = useRef({ asked: false, shown: false });

  useEffect(() => {
    if (state.current.asked && !state.current.shown) return;
    const controller = new AbortController();
    void readReminder(controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      state.current = { asked: true, shown: state.current.shown || next !== null };
      setReminder(next);
    });
    return () => controller.abort();
  }, [pathname]);

  if (!reminder) return null;
  const fee = membershipAmount(reminder.feeKurus);
  return (
    <>
      <Notice className="shell-strip__notice" tone="warning">
        {reminder.label} yılı üyesi değilsin. Yıllık ücret {fee}.
        {reminder.paymentNote ? (
          <Button onClick={() => setOpenedOn(pathname)} ref={trigger} size="sm" type="button" variant="link">
            Nasıl ödenir
          </Button>
        ) : null}
      </Notice>
      {reminder.paymentNote && openedOn === pathname ? (
        <TaskDialog finalFocus={trigger} onDismiss={() => setOpenedOn(null)} title="Nasıl ödenir">
          <TaskBody>
            <TaskDetails items={[{ label: `${reminder.label} yılı ücreti`, value: fee }]} />
            <MembershipPaymentNote note={reminder.paymentNote} />
          </TaskBody>
        </TaskDialog>
      ) : null}
    </>
  );
}

"use client";

import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { MembershipPaymentNote } from "@/components/membership-payment-note";
import { useLatestMembership } from "@/components/membership-provider";
import { TaskBody, TaskDetails, TaskDialog } from "@/components/task-dialog";
import { membershipAmount } from "@/lib/membership";

/**
 * The line over every page for a team member who has not paid this year's fee. It has no close
 * button: it goes away once the payment is recorded (`MembershipProvider` asks). The live region
 * is there from the start and empty, because a screen reader reads what is added to one, not
 * always one that arrives with its text.
 */
export function MembershipStrip() {
  const pathname = usePathname();
  const latest = useLatestMembership();
  /** The page the dialog was opened on: moving to another page closes it. */
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const year = latest?.reminder ? latest.year : null;
  const fee = year ? membershipAmount(year.feeKurus) : "";
  return (
    <>
      <div aria-atomic="true" aria-live="polite">
        {year ? (
          // The region around it speaks; Notice's own role would make it speak twice
          <Notice className="shell-strip__notice" role={undefined} tone="warning">
            {/* A narrow screen breaks the line between the two sentences, not inside one */}
            <p><span>{year.label} üyeliğin yok.</span> <span>Yıllık ücret {fee}.</span></p>
            {year.paymentNote ? (
              <Button onClick={() => setOpenedOn(pathname)} ref={trigger} size="sm" type="button" variant="outline">
                Nasıl ödenir
              </Button>
            ) : null}
          </Notice>
        ) : null}
      </div>
      {year?.paymentNote && openedOn === pathname ? (
        <TaskDialog finalFocus={trigger} onDismiss={() => setOpenedOn(null)} title="Nasıl ödenir">
          <TaskBody>
            <TaskDetails items={[{ label: `${year.label} yılı ücreti`, value: fee }]} />
            <MembershipPaymentNote note={year.paymentNote} />
          </TaskBody>
        </TaskDialog>
      ) : null}
    </>
  );
}

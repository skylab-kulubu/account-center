"use client";

import { CalendarCheck } from "lucide-react";
import { useRef, useState } from "react";
import { MembershipPaymentNote } from "@/components/membership-payment-note";
import { SettingsRow } from "@/components/settings";
import { TaskBody, TaskDetails, TaskDialog } from "@/components/task-dialog";
import { membershipAmount, membershipDay, membershipStatusText } from "@/lib/membership";
import type { Membership } from "@/lib/membership";

/** The first row of the club profile's Üyelik group: this year's state; opened, the payment or how to pay, and the past years. */
export function MembershipRow({ membership }: { membership: Membership }) {
  const [opened, setOpened] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { year, payment, past } = membership;
  const title = `${year.label} yılı`;
  return (
    <>
      <SettingsRow
        buttonRef={trigger}
        detail={membershipStatusText(membership)}
        icon={<CalendarCheck aria-hidden="true" />}
        onPress={() => setOpened(true)}
        title={title}
      />
      {opened ? (
        <TaskDialog
          description={membershipStatusText(membership)}
          finalFocus={trigger}
          onDismiss={() => setOpened(false)}
          title={title}
        >
          <TaskBody>
            <TaskDetails
              items={[
                ...(payment
                  ? [
                      { label: "Ödeme günü", value: membershipDay(payment.receivedOn) },
                      { label: "Tutar", value: membershipAmount(payment.amountKurus) },
                    ]
                  : [{ label: "Yıllık ücret", value: membershipAmount(year.feeKurus) }]),
                ...(past.length > 0 ? [{ label: "Geçmiş yıllar", value: past.join(", ") }] : []),
              ]}
            />
            {!payment && year.paymentNote ? <MembershipPaymentNote note={year.paymentNote} titled /> : null}
          </TaskBody>
        </TaskDialog>
      ) : null}
    </>
  );
}

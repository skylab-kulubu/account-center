"use client";

import { CalendarCheck } from "lucide-react";
import { useRef, useState } from "react";
import { MembershipPaymentNote } from "@/components/membership-payment-note";
import { useShownMembership } from "@/components/membership-provider";
import { SettingsRow } from "@/components/settings";
import { TaskBody, TaskDetails, TaskDialog } from "@/components/task-dialog";
import { membershipAmount, membershipDay, membershipStatusText } from "@/lib/membership";
import type { Membership } from "@/lib/membership";

/** The last row of the club profile's Üyelik group: this year's state; opened, the payment or how to pay, and the past years. */
export function MembershipRow({ read, membership: loaded }: { read: string; membership: Membership }) {
  const membership = useShownMembership(read, loaded);
  const [opened, setOpened] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!membership) return null;
  const { status, year, payment, past } = membership;
  const title = `${year.label} yılı`;
  const details = [
    ...(status === "not_member" ? [{ label: "Yıllık ücret", value: membershipAmount(year.feeKurus) }] : []),
    ...(payment
      ? [
          { label: "Ödeme günü", value: membershipDay(payment.receivedOn) },
          { label: "Tutar", value: membershipAmount(payment.amountKurus) },
        ]
      : []),
    ...(past.length > 0 ? [{ label: "Geçmiş yıllar", value: past.join(", ") }] : []),
  ];
  return (
    <>
      <SettingsRow
        buttonRef={trigger}
        detail={membershipStatusText(membership)}
        icon={<CalendarCheck aria-hidden="true" />}
        // A member whose payment is not linked yet may have nothing to open
        onPress={details.length > 0 ? () => setOpened(true) : undefined}
        title={title}
      />
      {opened && details.length > 0 ? (
        <TaskDialog
          description={membershipStatusText(membership)}
          finalFocus={trigger}
          onDismiss={() => setOpened(false)}
          title={title}
        >
          <TaskBody>
            <TaskDetails items={details} />
            {status === "not_member" && year.paymentNote ? <MembershipPaymentNote note={year.paymentNote} titled /> : null}
          </TaskBody>
        </TaskDialog>
      ) : null}
    </>
  );
}

/** The home page's short line about the same, leading to the club profile. */
export function HomeMembershipRow({ read, membership: loaded }: { read: string; membership: Membership }) {
  const membership = useShownMembership(read, loaded);
  if (!membership) return null;
  return (
    <SettingsRow
      detail={membershipStatusText(membership)}
      href="/club-profile"
      title={`${membership.year.label} yılı üyeliği`}
    />
  );
}

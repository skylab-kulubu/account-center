import { SettingsRow } from "@/components/settings";
import { MembershipRow } from "@/components/membership-row";
import { membershipStatusText } from "@/lib/membership";
import { loadMembership } from "@/server/membership/read";

/** This year's membership on the club profile; the page streams it in. No row while there is nothing certain to say. */
export async function ClubProfileMembership() {
  const membership = await loadMembership();
  return membership ? <MembershipRow membership={membership} /> : null;
}

/** The home page's short line, leading to the club profile. */
export async function HomeMembership() {
  const membership = await loadMembership();
  if (!membership) return null;
  return (
    <SettingsRow
      detail={membershipStatusText(membership)}
      href="/club-profile"
      title={`${membership.year.label} yılı üyeliği`}
    />
  );
}

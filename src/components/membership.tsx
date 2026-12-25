import { randomUUID } from "node:crypto";
import { HomeMembershipRow, MembershipRow } from "@/components/membership-row";
import { loadMembership } from "@/server/membership/read";

/** This year's membership on the club profile; the page streams it in. No row while there is nothing certain to say. */
export async function ClubProfileMembership() {
  const membership = await loadMembership();
  if (!membership) return null;
  const read = randomUUID();
  return <MembershipRow key={read} membership={membership} read={read} />;
}

/** The home page's short line, leading to the club profile. */
export async function HomeMembership() {
  const membership = await loadMembership();
  if (!membership) return null;
  const read = randomUUID();
  return <HomeMembershipRow key={read} membership={membership} read={read} />;
}

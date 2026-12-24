import { TeamInvitationDecline } from "@/components/team-invitation-decline";

export const metadata = { title: "Daveti reddet", referrer: "no-referrer" };

/** Where the mail's decline link lands, signed in or not. Opening it changes nothing: mail scanners open links too. */
export default function TeamInvitationDeclinePage() {
  return <TeamInvitationDecline />;
}

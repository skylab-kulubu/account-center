import { AtSign, Hash, Nfc, Phone } from "lucide-react";
import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";
import { Suspense } from "react";
import { AccountDataProblem } from "@/components/account-data-problem";
import { AppleWalletCard } from "@/components/apple-wallet-card";
import { ClubProfileEditor } from "@/components/club-profile-editor";
import { ClubProfileMembership } from "@/components/membership";
import { AccountPageHeader, SettingsGroup, SettingsRow } from "@/components/settings";
import { SkyPassWalletCard } from "@/components/skypass-wallet-card";
import { StudentCardRow } from "@/components/student-card-row";
import { TeamPageConsentSection } from "@/components/team-page-consent";
import { accountRoute } from "@/config/account-routes";
import { loadClubProfilePage } from "@/server/club-profile/page-data";
import type { ClubProfileState } from "@/server/club-profile/page-data";
import type { ClubProfileProblem } from "@/server/club-profile/problem";

const route = accountRoute("/club-profile");

export const metadata = { title: route.documentTitle };

function ClubProfileNotice({ state }: { state: Exclude<ClubProfileState, { status: "ready" }> }) {
  if (state.status === "disabled") return <Notice title="Kulüp profili kullanılamıyor" />;
  const problem: ClubProfileProblem = state.problem;
  return (
    <Notice
      action={(
        <Button
          render={<Link href={problem.status === 401 ? "/login?returnTo=%2Fclub-profile" : "/club-profile"} />}
          size="sm"
          variant="link"
        >
          {problem.status === 401 ? "Yeniden giriş yap" : "Yeniden dene"}
        </Button>
      )}
      title={problem.title}
      tone="warning"
    >
      {problem.detail}
    </Notice>
  );
}

export default async function ClubProfilePage() {
  const data = await loadClubProfilePage();
  const club = data.clubProfile.status === "ready" ? data.clubProfile.value : null;
  const identity = data.identity.ok ? data.identity.value : null;
  const coreCopy = data.clubProfile.status === "disabled" ? "Kullanılamıyor" : "Yüklenemedi";
  const skyNumber = club?.skyNumber ?? identity?.skyNumber ?? null;
  const schoolEmail = club?.schoolEmail ?? identity?.schoolEmail ?? null;
  const identityNeedsLogin = !data.identity.ok && data.identity.problem.status === 401;
  const clubState = data.clubProfile;
  /** One re-login card is enough when both reads failed on the same session token. */
  const clubNotice = clubState.status === "ready" ||
    (clubState.status === "problem" && clubState.problem.status === 401 && identityNeedsLogin)
    ? null
    : clubState;

  return (
    <div className="page-stack">
      <AccountPageHeader route={route} />

      {!data.identity.ok ? <AccountDataProblem problem={data.identity.problem} retryHref="/club-profile" /> : null}

      {clubNotice ? <ClubProfileNotice state={clubNotice} /> : null}

      {club ? <ClubProfileEditor initial={club} csrfToken={data.csrfToken} /> : null}

      <SettingsGroup
        footer="Okul adresi YTÜ hesabından gelir; telefonu yönetim ekibi günceller."
        title="Üyelik"
      >
        <SettingsRow
          detail={skyNumber ?? (club ? "Henüz verilmedi" : coreCopy)}
          icon={<Hash aria-hidden="true" />}
          title="SKY numarası"
        />
        {club
          ? <StudentCardRow initialLinked={club.studentCardLinked} csrfToken={data.csrfToken} />
          : <SettingsRow detail={coreCopy} icon={<Nfc aria-hidden="true" />} title="Öğrenci kartı" />}
        <SettingsRow detail={schoolEmail ?? "Kayıtlı değil"} icon={<AtSign aria-hidden="true" />} title="Okul e-postası" />
        <SettingsRow
          detail={club ? club.phone ?? "Kayıtlı değil" : coreCopy}
          icon={<Phone aria-hidden="true" />}
          title="Telefon"
        />
        {/* Its own core read, streamed in: a slow core holds nothing back. Last, so no row moves under a finger when it arrives */}
        <Suspense fallback={null}>
          <ClubProfileMembership />
        </Suspense>
      </SettingsGroup>

      {club && data.skyPassWallet.status === "ready" ? (
        <SkyPassWalletCard
          initialIssued={data.skyPassWallet.issued}
          csrfToken={data.csrfToken}
          {...(data.appleWallet.status === "ready" ? { appleOffered: true } : {})}
        />
      ) : null}

      {club && data.appleWallet.status === "ready" ? (
        <AppleWalletCard
          available={data.appleWallet.available}
          initialIssued={data.appleWallet.issued}
          csrfToken={data.csrfToken}
        />
      ) : null}

      {data.teamPage.status === "shown" ? (
        <TeamPageConsentSection csrfToken={data.csrfToken} initial={data.teamPage.value} returnTo={route.href} />
      ) : null}
    </div>
  );
}

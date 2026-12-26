import Link from "next/link";
import { ChevronDown, Crown, ShieldCheck, UserRound, Users } from "lucide-react";
import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import { Fragment } from "react";
import { SettingsGroup, SettingsRow } from "@/components/settings";
import type { AccountProblem } from "@/server/keycloak-account/problem";
import type {
  ApplicationAccess,
  PermissionsViewModel,
  PrivilegeLevel,
  TeamMembership,
} from "@/server/permissions/view-model";

const teamRoleCopy: Readonly<Record<TeamMembership["role"], string>> = {
  member: "Ekibin etkinliklerine ve kaynaklarına erişebilirsin.",
  leader: "Ekibin etkinliklerini, biletlerini ve sertifikalarını yönetebilirsin.",
  coordinator: "Ekibin etkinliklerini, biletlerini ve sertifikalarını yönetebilirsin.",
};

export function TeamsSection({
  teams,
  problem,
}: {
  teams: readonly TeamMembership[];
  problem: AccountProblem | null;
}) {
  if (problem) {
    return (
      <SettingsGroup bare title="Ekiplerim">
        <Notice
          action={<Button render={<Link href="/permissions" />} size="sm" variant="link">Yeniden dene</Button>}
          title={problem.title}
          tone="warning"
        >
          {problem.detail} Uygulama yetkilerin aşağıda görünmeye devam eder.
        </Notice>
      </SettingsGroup>
    );
  }
  return (
    <SettingsGroup title="Ekiplerim">
      {teams.length === 0
        ? <SettingsRow icon={<Users aria-hidden="true" />} title="Ekibin yok" />
        : teams.map((team) => {
          const extras = [team.doorScan ? "Ekip kapı taraması açık" : null, team.publicListing ? "Herkese açık listede" : null]
            .filter((extra): extra is string => extra !== null);
          return (
            <SettingsRow
              badge={<span className="text-sm text-muted-foreground">{team.roleLabel}</span>}
              detail={(
                <>
                  {teamRoleCopy[team.role]}
                  {extras.map((extra) => <Fragment key={extra}>{" "}<span className="block">{extra}</span></Fragment>)}
                </>
              )}
              icon={team.role === "member" ? <Users aria-hidden="true" /> : <Crown aria-hidden="true" />}
              key={team.path}
              title={team.name}
            />
          );
        })}
    </SettingsGroup>
  );
}

const fallbackPrivilege: Readonly<Record<PermissionsViewModel["membership"], { title: string; description: string }>> = {
  member: {
    title: "Ekip üyesi",
    description: "Ekiplerinin dışındaki kulüp kaynaklarını yönetemezsin.",
  },
  guest: {
    title: "Kullanıcı",
    description: "Yalnız kendi hesabını yönetebilirsin.",
  },
};

export function PrivilegeSection({
  privileges,
  membership,
}: {
  privileges: readonly PrivilegeLevel[];
  membership: PermissionsViewModel["membership"];
}) {
  return (
    <SettingsGroup title="Yetki seviyesi">
      {privileges.length === 0 ? (
        <SettingsRow
          detail={fallbackPrivilege[membership].description}
          icon={<UserRound aria-hidden="true" />}
          title={fallbackPrivilege[membership].title}
        />
      ) : privileges.map((privilege) => (
        <SettingsRow
          detail={privilege.description}
          icon={<ShieldCheck aria-hidden="true" />}
          key={privilege.kind}
          title={privilege.label}
        />
      ))}
    </SettingsGroup>
  );
}

export function ApplicationsSection({ applications }: { applications: readonly ApplicationAccess[] }) {
  if (applications.length === 0) {
    return (
      <SettingsGroup title="Uygulama yetkileri">
        <SettingsRow title="Uygulama yetkin yok" />
      </SettingsGroup>
    );
  }
  return (
    <SettingsGroup bare title="Uygulama yetkileri" titleHidden>
      <div className="flex flex-col gap-5">
        {applications.map((application) => (
          <SettingsGroup
            description={application.description}
            footer={application.unlabelledCount > 0
              ? `${application.permissions.length > 0 ? "Ayrıca " : ""}${application.unlabelledCount} teknik yetki daha var; kodları aşağıdaki teknik ayrıntılarda.`
              : undefined}
            key={application.clientId}
            level={3}
            bare={application.permissions.length === 0}
            title={application.name}
          >
            {application.permissions.map((permission) => (
              <SettingsRow detail={permission.description} key={permission.code} title={permission.label} />
            ))}
          </SettingsGroup>
        ))}
      </div>
    </SettingsGroup>
  );
}

function TechnicalCodes({ title, codes }: { title: string; codes: readonly string[] }) {
  if (codes.length === 0) return null;
  return (
    <>
      <h3 className="mt-4 mb-2 font-medium text-foreground">{title}</h3>
      <ul className="flex flex-col gap-1 font-mono wrap-anywhere">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ul>
    </>
  );
}

/** The codes behind the page, for a report to the board; folded, and never outside this box. */
export function TechnicalDetails({ technical }: { technical: PermissionsViewModel["technical"] }) {
  const empty = technical.groupPaths.length === 0 && technical.roles.length === 0;
  return (
    <details className="group rounded-xl border border-border bg-popover text-xs text-muted-foreground">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between rounded-xl px-4 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        Teknik ayrıntılar
        <ChevronDown aria-hidden="true" className="size-4.5 text-subtle-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-4 pb-4">
        <p>Yetki sorunu bildirirken bunları paylaş.</p>
        {empty ? <p>Kayıtlı grup yolu ya da rol kodu yok.</p> : null}
        <TechnicalCodes codes={technical.groupPaths} title="Grup yolları" />
        <TechnicalCodes codes={technical.roles.map((role) => `${role.clientId} · ${role.code}`)} title="Rol kodları" />
      </div>
    </details>
  );
}

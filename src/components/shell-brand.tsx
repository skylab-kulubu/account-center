"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  MenuItem,
  MenuLinkItem,
} from "@skylab-kulubu/skylcn-ui";
import { Check, ChevronsUpDown } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { SkyLabMark } from "@/components/skylab-mark";
import { launcherApps, SELF_APP, SHELL_APP_ICONS } from "@/lib/shell-apps";
import type { ShellApp } from "@/lib/shell-apps";

/**
 * The launcher button's name for assistive tech. It holds the visible "SKY LAB Hesap" (WCAG 2.5.3, label
 * in name: a voice user says what they see) and must not start with "Hesap", as the account button's does.
 */
export const LAUNCHER_LABEL = "SKY LAB Hesap, uygulamalar";
/** The open menu's name. */
export const LAUNCHER_MENU_LABEL = "SKY LAB uygulamaları";

function BrandBody() {
  return (
    <>
      <SkyLabMark className="shell-brand__mark" size={26} />
      <span className="shell-brand__name">SKY LAB</span>
      <span className="shell-brand__product">Hesap</span>
    </>
  );
}

/**
 * One app in the launcher, as skylcn-ui's SidebarBrand draws its consoles: the icon in a small box
 * (the brand's lilac for the current one), the name with a line under it, and a tick on the current.
 */
function AppRow({ app, current }: { app: ShellApp; current: boolean }) {
  const Icon = app.icon ? SHELL_APP_ICONS[app.icon] : undefined;
  return (
    <>
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-md border ${
          current ? "border-skylab-400/40 bg-skylab-500/10 text-skylab-300" : "border-border bg-muted text-muted-foreground"
        }`}
      >
        {Icon ? <Icon aria-hidden className="size-4!" strokeWidth={1.75} /> : (
          <span aria-hidden className="text-2xs font-semibold">{app.name.slice(0, 1)}</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-xs font-medium ${current ? "text-foreground" : "text-secondary-foreground"}`}>
          {app.name}
          {current ? <span className="sr-only"> (şu an)</span> : null}
        </span>
        {app.description ? (
          <span className="text-3xs text-subtle-foreground block leading-snug text-pretty">{app.description}</span>
        ) : null}
      </span>
      {current ? <Check aria-hidden className="size-3.5! shrink-0 text-skylab-400" /> : null}
    </>
  );
}

/**
 * "SKY LAB | Hesap" at the top left. With the other SKY LAB apps core says the person may open
 * (`src/lib/shell-apps.ts`) it is the club's app launcher, as in Microsoft 365: ⌃⌄, a row per app,
 * Hesap merkezi ticked, the others links. With Account Center alone, or no answer from core, it
 * stays the plain link to the home page it was.
 */
export function ShellBrand({ apps = [] }: { apps?: readonly ShellApp[] }) {
  const rows = useMemo(() => launcherApps(apps), [apps]);
  if (rows.length < 2) {
    return (
      <Link className="shell-brand" href="/" aria-label="Hesap, ana sayfa">
        <BrandBody />
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="shell-brand shell-brand--launcher" aria-label={LAUNCHER_LABEL}>
        <BrandBody />
        <ChevronsUpDown aria-hidden className="shell-brand__chevron" size={16} />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label={LAUNCHER_MENU_LABEL} align="start" sideOffset={4} className="w-64">
        {rows.map((app) =>
          app.id === SELF_APP.id ? (
            // The current app: ticked for the eye, aria-current and "(şu an)" for a screen reader
            <MenuItem key={app.id} className="gap-2.5 py-1.5" aria-current="true">
              <AppRow app={app} current />
            </MenuItem>
          ) : (
            <MenuLinkItem key={app.id} href={app.url} className="gap-2.5 py-1.5">
              <AppRow app={app} current={false} />
            </MenuLinkItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

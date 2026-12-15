"use client";

import { createContext, useContext } from "react";

/**
 * The inbox the shell knows of, for the pages that show it outside the side menu (the home list on
 * a phone): whether Bildirimler exists here (SkyNotify configured) and its unseen count, null while
 * unknown. Outside the shell there is no inbox.
 */
export type ShellInbox = Readonly<{ enabled: boolean; unseen: number | null }>;

export const ShellInboxContext = createContext<ShellInbox>({ enabled: false, unseen: null });

export function useShellInbox() {
  return useContext(ShellInboxContext);
}

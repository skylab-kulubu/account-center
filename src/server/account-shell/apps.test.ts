// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { shellCache } from "@/lib/shell-apps";
import type { ShellApp } from "@/lib/shell-apps";
import { readShellApps } from "@/server/account-shell/apps";

vi.mock("@/server/access-gate/current-session", () => ({ currentAccountSession: vi.fn() }));
vi.mock("@/server/auth/services", () => ({ getAuthServices: vi.fn() }));

const session = { id: "session-1", subject: "sub-1" };
const mail = { id: "mail", name: "Mail", url: "https://mail.yildizskylab.com" };

type AppsMock = ReturnType<typeof vi.fn<(accessToken: string) => Promise<ShellApp[] | null>>>;

function services(
  apps: AppsMock | null,
  accessToken = vi.fn<(session: { id: string; subject: string }) => Promise<string>>().mockResolvedValue("token-1"),
) {
  return { account: { accessToken }, coreShell: apps ? { apps } : null };
}

const appsMock = () => vi.fn<(accessToken: string) => Promise<ShellApp[] | null>>();

describe("readShellApps", () => {
  it("is empty without core (CORE_API_URL unset), and asks nothing", async () => {
    const accessToken = vi.fn<(session: { id: string; subject: string }) => Promise<string>>();
    await expect(readShellApps(services(null, accessToken), session, shellCache())).resolves.toEqual([]);
    expect(accessToken).not.toHaveBeenCalled();
  });

  it("asks core with the session's token, once a minute per person", async () => {
    const apps = appsMock().mockResolvedValue([mail]);
    const registry = services(apps);
    const store = shellCache();
    await expect(readShellApps(registry, session, store)).resolves.toEqual([mail]);
    await expect(readShellApps(registry, { id: "session-2", subject: "sub-1" }, store)).resolves.toEqual([mail]);
    expect(apps).toHaveBeenCalledTimes(1);
    expect(apps).toHaveBeenCalledWith("token-1");
    expect(registry.account.accessToken).toHaveBeenCalledWith(session);
  });

  it("is empty when core does not answer or the token cannot be had", async () => {
    await expect(readShellApps(services(appsMock().mockResolvedValue(null)), session, shellCache())).resolves.toEqual([]);
    const noToken = services(
      appsMock(),
      vi.fn<(session: { id: string; subject: string }) => Promise<string>>().mockRejectedValue(new Error("reauthenticate")),
    );
    await expect(readShellApps(noToken, session, shellCache())).resolves.toEqual([]);
    expect(noToken.coreShell!.apps).not.toHaveBeenCalled();
  });
});

// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { shellCache } from "@/lib/shell-apps";
import type { ShellApp } from "@/lib/shell-apps";
import { readShellApps } from "@/server/account-shell/apps";

vi.mock("@/server/access-gate/current-session", () => ({ currentAccountSession: vi.fn() }));
vi.mock("@/server/auth/services", () => ({ getAuthServices: vi.fn() }));

const session = { id: "session-1", subject: "sub-1" };
const mail = { id: "mail", name: "Mail", url: "https://mail.yildizskylab.com" };

type AppsMock = ReturnType<typeof vi.fn<(accessToken: string) => Promise<ShellApp[] | "unauthorized" | null>>>;

function services(
  apps: AppsMock | null,
  accessToken = vi.fn<(session: { id: string; subject: string }, options?: { forceRefresh?: boolean }) => Promise<string>>().mockResolvedValue("token-1"),
) {
  return { account: { accessToken }, coreShell: apps ? { apps } : null };
}

const appsMock = () => vi.fn<(accessToken: string) => Promise<ShellApp[] | "unauthorized" | null>>();

describe("readShellApps", () => {
  it("is empty without core (CORE_API_URL unset), and asks nothing", async () => {
    const accessToken = vi.fn<(session: { id: string; subject: string }, options?: { forceRefresh?: boolean }) => Promise<string>>();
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
      vi.fn<(session: { id: string; subject: string }, options?: { forceRefresh?: boolean }) => Promise<string>>().mockRejectedValue(new Error("reauthenticate")),
    );
    await expect(readShellApps(noToken, session, shellCache())).resolves.toEqual([]);
    expect(noToken.coreShell!.apps).not.toHaveBeenCalled();
  });

  it("asks once more with a force-refreshed token when core refuses the bearer", async () => {
    const apps = appsMock().mockResolvedValueOnce("unauthorized").mockResolvedValueOnce([mail]);
    const registry = services(apps);
    registry.account.accessToken.mockResolvedValueOnce("token-1").mockResolvedValueOnce("token-2");
    await expect(readShellApps(registry, session, shellCache())).resolves.toEqual([mail]);
    expect(registry.account.accessToken).toHaveBeenNthCalledWith(1, session);
    expect(registry.account.accessToken).toHaveBeenNthCalledWith(2, session, { forceRefresh: true });
    expect(apps.mock.calls).toEqual([["token-1"], ["token-2"]]);
  });

  it("is empty when core refuses the refreshed token too, and refreshes only once", async () => {
    const apps = appsMock().mockResolvedValue("unauthorized");
    const registry = services(apps);
    await expect(readShellApps(registry, session, shellCache())).resolves.toEqual([]);
    expect(apps).toHaveBeenCalledTimes(2);
    expect(registry.account.accessToken).toHaveBeenCalledTimes(2);
  });

  it("does not refresh for other failures", async () => {
    const registry = services(appsMock().mockResolvedValue(null));
    await expect(readShellApps(registry, session, shellCache())).resolves.toEqual([]);
    expect(registry.account.accessToken).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { launcherApps, otherApps, SELF_APP, shellAppsFrom, shellCache, SHELL_APP_ICONS } from "@/lib/shell-apps";
import type { ShellApp } from "@/lib/shell-apps";

const APP = {
  admin: { id: "admin", name: "Yönetim", description: "Üyeler ve etkinlikler", icon: "shield-check", url: "https://admin.yildizskylab.com" },
  forms: { id: "forms", name: "Forms", description: "Formlar ve başvurular", icon: "clipboard-list", url: "https://forms.yildizskylab.com/admin" },
  notify: { id: "notify", name: "Notify", description: "E-posta ve bildirim gönderimi", icon: "send", url: "https://notify.yildizskylab.com" },
  mail: { id: "mail", name: "Mail", description: "Kulüp e-postası", icon: "mail", url: "https://mail.yildizskylab.com" },
  account: { id: "account", name: "Hesap merkezi", description: "Profil, giriş ve güvenlik", icon: "circle-user", url: "https://my.yildizskylab.com" },
} satisfies Record<string, ShellApp>;

describe("shellAppsFrom", () => {
  it("reads core's apps in its order and ignores the photo and unknown members", () => {
    expect(shellAppsFrom({
      apps: [{ ...APP.admin, extra: true }, APP.mail, APP.account],
      profilePicture: { url: "https://cdn.yildizskylab.com/x/card.jpg" },
    })).toEqual([APP.admin, APP.mail, APP.account]);
  });

  it("is null when the answer has no apps list", () => {
    for (const body of [null, "x", [], {}, { apps: {} }, { apps: null }]) expect(shellAppsFrom(body)).toBeNull();
  });

  it("leaves out rows without an id, a name or an https address, and a second row with the same id", () => {
    expect(shellAppsFrom({
      apps: [
        null,
        "admin",
        { ...APP.admin, id: "Admin" },
        { ...APP.forms, name: "  " },
        { ...APP.notify, url: "http://notify.yildizskylab.com" },
        { ...APP.notify, url: "javascript:alert(1)" },
        { ...APP.notify, url: "https://u:p@notify.yildizskylab.com" },
        APP.mail,
        { ...APP.mail, name: "Mail 2" },
        { id: "account", name: "Hesap merkezi", url: "https://my.yildizskylab.com", description: 3, icon: "" },
      ],
    })).toEqual([APP.mail, { id: "account", name: "Hesap merkezi", url: "https://my.yildizskylab.com" }]);
  });

  it("is empty for an empty list", () => {
    expect(shellAppsFrom({ apps: [], profilePicture: null })).toEqual([]);
  });
});

describe("launcherApps", () => {
  it("keeps core's list when it already holds Account Center", () => {
    expect(launcherApps([APP.admin, APP.mail, APP.account]).map(({ id }) => id)).toEqual(["admin", "mail", "account"]);
  });

  it("adds Account Center's own row in its catalog place when core left it out", () => {
    expect(launcherApps([APP.admin, APP.mail]).map(({ id }) => id)).toEqual(["admin", "mail", "account"]);
    expect(launcherApps([APP.mail, { id: "place", name: "Place", url: "https://place.example" }]).map(({ id }) => id))
      .toEqual(["mail", "account", "place"]);
  });

  it("is empty when Account Center would be alone: the brand stays a plain link", () => {
    expect(launcherApps([])).toEqual([]);
    expect(launcherApps([APP.account])).toEqual([]);
  });

  it("puts the self row's own values in when added", () => {
    expect(launcherApps([APP.mail])).toEqual([APP.mail, SELF_APP]);
  });
});

describe("otherApps", () => {
  it("lists every app but Account Center", () => {
    expect(otherApps([APP.admin, APP.forms, APP.notify, APP.mail, APP.account])).toEqual([APP.admin, APP.forms, APP.notify, APP.mail]);
    expect(otherApps([APP.account])).toEqual([]);
  });
});

describe("SHELL_APP_ICONS", () => {
  it("knows every catalog icon", () => {
    for (const app of Object.values(APP)) expect(SHELL_APP_ICONS[app.icon]).toBeDefined();
    expect(SHELL_APP_ICONS["unknown-icon"]).toBeUndefined();
  });
});

describe("shellCache", () => {
  it("asks once per subject while the answer is fresh, and again after a minute", async () => {
    let now = 0;
    const cache = shellCache({ now: () => now });
    const load = vi.fn().mockResolvedValue([APP.mail]);
    await expect(cache.get("sub-a", load)).resolves.toEqual([APP.mail]);
    await cache.get("sub-a", load);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.get("sub-b", load);
    expect(load).toHaveBeenCalledTimes(2);
    now = 60_001;
    await cache.get("sub-a", load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("shares one question between pages asked for at once", async () => {
    const cache = shellCache();
    let resolve!: (apps: ShellApp[]) => void;
    const load = vi.fn(() => new Promise<ShellApp[]>((done) => (resolve = done)));
    const first = cache.get("sub", load);
    const second = cache.get("sub", load);
    resolve([APP.admin]);
    await expect(Promise.all([first, second])).resolves.toEqual([[APP.admin], [APP.admin]]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("holds a failure for ten seconds only, and reads a rejection as a failure", async () => {
    let now = 0;
    const cache = shellCache({ now: () => now });
    const load = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down")).mockResolvedValue([APP.mail]);
    await expect(cache.get("sub", load)).resolves.toBeNull();
    now = 5_000;
    await expect(cache.get("sub", load)).resolves.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    now = 10_001;
    await expect(cache.get("sub", load)).resolves.toBeNull();
    now = 20_002;
    await expect(cache.get("sub", load)).resolves.toEqual([APP.mail]);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("reads a load that throws at once as a failure", async () => {
    const cache = shellCache();
    await expect(cache.get("sub", () => { throw new Error("sync"); })).resolves.toBeNull();
  });

  it("drops the oldest person past its size", async () => {
    const cache = shellCache({ max: 2 });
    const load = vi.fn().mockResolvedValue([APP.mail]);
    await cache.get("a", load);
    await cache.get("b", load);
    await cache.get("c", load);
    await cache.get("b", load);
    expect(load).toHaveBeenCalledTimes(3);
    await cache.get("a", load);
    expect(load).toHaveBeenCalledTimes(4);
  });
});

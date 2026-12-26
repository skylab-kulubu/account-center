// @vitest-environment node

import { describe, expect, it } from "vitest";
import groupsFixture from "../../../tests/fixtures/keycloak-26.7.4-account-groups.json";
import { parseGroups } from "@/server/keycloak-account/schema";
import type { AccountGroup } from "@/server/keycloak-account/types";
import { buildPermissionsViewModel } from "@/server/permissions/view-model";

function group(path: string, attributes: Record<string, string[]> = {}): AccountGroup {
  const name = path.split("/").filter(Boolean).at(-1) ?? path;
  return { id: `id:${path}`, name, path, attributes };
}

describe("Permissions view model", () => {
  describe("teams from Keycloak groups", () => {
    it("lists a direct team membership with its Turkish display name", () => {
      const model = buildPermissionsViewModel({
        groups: [
          group("/UYELER"),
          group("/UYELER/ARGE/WEBLAB", { display_name_tr: ["WebLab"], team_slug: ["weblab"] }),
        ],
        authorization: {},
      });
      expect(model.membership).toBe("member");
      expect(model.teams).toEqual([{
        path: "/UYELER/ARGE/WEBLAB",
        name: "WebLab",
        role: "member",
        roleLabel: "Ekip üyesi",
        publicListing: false,
        doorScan: false,
      }]);
      expect(model.privileges).toEqual([]);
    });

    it("falls back to the last path segment when the group has no Turkish name", () => {
      const model = buildPermissionsViewModel({
        groups: [group("/UYELER/SKYSEC", { display_name_tr: ["   "] })],
        authorization: {},
      });
      expect(model.teams.map(({ name }) => name)).toEqual(["SKYSEC"]);
    });

    it("marks the person as leader or coordinator through the nested source group", () => {
      const model = buildPermissionsViewModel({
        groups: [
          group("/UYELER/ARGE/WEBLAB", { display_name_tr: ["WebLab"] }),
          group("/UYELER/ARGE/WEBLAB/LIDERLER"),
          group("/UYELER/GECEKODU/KOORDINATORLER"),
        ],
        authorization: {},
      });
      expect(model.teams).toEqual([
        expect.objectContaining({ path: "/UYELER/ARGE/WEBLAB", name: "WebLab", role: "leader", roleLabel: "Lider" }),
        expect.objectContaining({ path: "/UYELER/GECEKODU", name: "GECEKODU", role: "coordinator", roleLabel: "Koordinatör" }),
      ]);
    });

    it("keeps one card per team when the person sits in the team and its leader subgroup", () => {
      const model = buildPermissionsViewModel({
        groups: [
          group("/UYELER/ARGE/WEBLAB/LIDERLER"),
          group("/UYELER/ARGE/WEBLAB", { display_name_tr: ["WebLab"], team_door_scan: ["true"] }),
          group("/UYELER/ARGE/WEBLAB/KOORDINATORLER"),
        ],
        authorization: {},
      });
      expect(model.teams).toHaveLength(1);
      expect(model.teams[0]).toMatchObject({ name: "WebLab", role: "leader", doorScan: true });
    });

    it("reads the public listing and team door scan attributes case-insensitively", () => {
      const model = buildPermissionsViewModel({
        groups: [
          group("/UYELER/ARGE/ARTLAB", { public_listing: ["TRUE"], team_door_scan: ["false"] }),
          group("/UYELER/GECEKODU", { public_listing: ["yes"], team_door_scan: ["True"] }),
        ],
        authorization: {},
      });
      expect(model.teams.map(({ path, publicListing, doorScan }) => ({ path, publicListing, doorScan }))).toEqual([
        { path: "/UYELER/ARGE/ARTLAB", publicListing: true, doorScan: false },
        { path: "/UYELER/GECEKODU", publicListing: false, doorScan: true },
      ]);
    });

    it("orders leaders first and then by Turkish name", () => {
      const model = buildPermissionsViewModel({
        groups: [
          group("/UYELER/ARGE/WEBLAB", { display_name_tr: ["WebLab"] }),
          group("/UYELER/ARGE/ARTLAB", { display_name_tr: ["ArtLab"] }),
          group("/UYELER/ARGE/ARTLAB/LIDERLER"),
          group("/UYELER/ARGE/CHAINLAB", { display_name_tr: ["ChainLab"] }),
          group("/UYELER/ARGE/AIRLAB", { display_name_tr: ["AirLab"] }),
        ],
        authorization: {},
      });
      expect(model.teams.map(({ name }) => name)).toEqual(["ArtLab", "AirLab", "ChainLab", "WebLab"]);
    });

    it("does not turn the members root or groups outside it into teams", () => {
      const model = buildPermissionsViewModel({
        groups: [group("/UYELER"), group("/ARGE/WEBLAB", { display_name_tr: ["WebLab"] }), group("/EXTERNAL/PARTNER")],
        authorization: {},
      });
      expect(model.membership).toBe("guest");
      expect(model.teams).toEqual([]);
      expect(model.technical.groupPaths).toEqual(["/ARGE/WEBLAB", "/EXTERNAL/PARTNER", "/UYELER"]);
    });
  });

  describe("privilege level", () => {
    it("maps ADMIN, YK and DK membership to the club wording", () => {
      const model = buildPermissionsViewModel({
        groups: [group("/UYELER/DK"), group("/UYELER/YK/BASKAN"), group("/UYELER/ADMIN")],
        authorization: {},
      });
      expect(model.privileges).toEqual([
        { kind: "admin", label: "Yönetim", description: expect.stringContaining("ekip sınırı olmadan") },
        { kind: "board", label: "Yönetim Kurulu", description: expect.stringContaining("yönetebilirsin") },
        { kind: "audit", label: "Denetim Kurulu", description: expect.stringContaining("okuyabilirsin") },
      ]);
      expect(model.teams).toEqual([]);
    });

    it("keeps a privileged person's ordinary teams as teams", () => {
      const model = buildPermissionsViewModel({
        groups: [group("/UYELER/YK"), group("/UYELER/ARGE/WEBLAB", { display_name_tr: ["WebLab"] })],
        authorization: {},
      });
      expect(model.privileges.map(({ kind }) => kind)).toEqual(["board"]);
      expect(model.teams.map(({ name }) => name)).toEqual(["WebLab"]);
    });

    it("reports a person without any group as a plain user", () => {
      const model = buildPermissionsViewModel({ groups: [], authorization: {} });
      expect(model).toEqual({
        membership: "guest",
        teams: [],
        privileges: [],
        applications: [],
        technical: { groupPaths: [], roles: [] },
      });
    });
  });

  describe("application permissions from sky_authorization", () => {
    it("labels catalogued roles per application in catalog order", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: {
          skynotify: ["skynotify:lists:write", "skynotify:access"],
          core: ["url:create", "certificate:issue"],
        },
      });
      expect(model.applications.map(({ clientId, name }) => ({ clientId, name }))).toEqual([
        { clientId: "core", name: "SKY LAB hesabı" },
        { clientId: "skynotify", name: "Notify" },
      ]);
      expect(model.applications[0]?.permissions).toEqual([
        { code: "url:create", label: "Kısa bağlantı oluşturma", description: expect.stringContaining("kısa bağlantı") },
        { code: "certificate:issue", label: "Sertifika verme", description: expect.stringContaining("sertifika") },
      ]);
      expect(model.applications[1]?.permissions.map(({ label }) => label)).toEqual([
        "Notify’a giriş",
        "Alıcı listesi yönetimi",
      ]);
      expect(model.technical.roles).toEqual([
        { clientId: "core", code: "certificate:issue" },
        { clientId: "core", code: "url:create" },
        { clientId: "skynotify", code: "skynotify:access" },
        { clientId: "skynotify", code: "skynotify:lists:write" },
      ]);
    });

    it("explains SkyNotify's content roles: system mails and others' bulk sends", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: { skynotify: ["skynotify:system-mails:read", "skynotify:mails:write"] },
      });
      expect(model.applications[0]?.unlabelledCount).toBe(0);
      expect(model.applications[0]?.permissions).toEqual([
        {
          code: "skynotify:mails:write",
          label: "E-posta gönderme",
          description: expect.stringContaining("başkalarının toplu gönderimlerinin içeriğini de"),
        },
        {
          code: "skynotify:system-mails:read",
          label: "Sistem e-postalarını okuma",
          description: expect.stringContaining("sistem e-postalarının içeriğini"),
        },
      ]);
    });

    it("folds legacy Skyforms client ids into one application", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: { forms: ["skyforms:access"], skyforms: ["skyforms:form:manage"], dotnet: ["skyforms:*"] },
      });
      expect(model.applications).toHaveLength(1);
      expect(model.applications[0]).toMatchObject({ clientId: "forms", name: "Forms", unlabelledCount: 0 });
      expect(model.applications[0]?.permissions.map(({ code }) => code)).toEqual([
        "skyforms:access",
        "skyforms:form:manage",
        "skyforms:*",
      ]);
    });

    it("names CMS access after the site client it belongs to", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: {
          "frontend-main": ["cms:access", "content:read", "content:write", "client:admin"],
          "frontend-arge": ["content:read"],
          "frontend-artlab": ["cms:access"],
          "unknown-site": ["cms:access"],
        },
      });
      expect(model.applications.map(({ clientId, name, permissions, unlabelledCount }) => ({
        clientId,
        name,
        labels: permissions.map(({ label }) => label),
        unlabelledCount,
      }))).toEqual([
        { clientId: "frontend-arge", name: "AR-GE sitesi", labels: ["İçerik okuma"], unlabelledCount: 0 },
        { clientId: "frontend-artlab", name: "ARTLAB sitesi", labels: ["İçerik düzenleme"], unlabelledCount: 0 },
        {
          clientId: "frontend-main",
          name: "yildizskylab.com",
          // cms:access contains content:read and content:write: one row, the codes stay technical.
          labels: ["İçerik düzenleme", "Site yönetimi"],
          unlabelledCount: 0,
        },
        { clientId: "unknown-site", name: "unknown-site", labels: ["İçerik düzenleme"], unlabelledCount: 0 },
      ]);
    });

    it("keeps content rows when the client's catalog does not label cms:access", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: { admin: ["cms:access", "content:read", "content:write"] },
      });
      expect(model.applications).toHaveLength(1);
      expect(model.applications[0]).toMatchObject({ clientId: "admin", unlabelledCount: 1 });
      expect(model.applications[0]?.permissions.map(({ code }) => code)).toEqual(["content:read", "content:write"]);
      expect(model.technical.roles.map(({ code }) => code)).toEqual(["cms:access", "content:read", "content:write"]);
    });

    it("shows SkyMail, YıldızPlace and SkyCloud with every role a person can hold", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: {
          skymail: ["skymail:manage", "skymail:use"],
          place: ["place:admin", "place:moderator"],
          skycloud: ["skycloud:access", "admin"],
          "cloudflare-zero-trust": ["cloudflare:zero-trust:access"],
        },
      });
      expect(model.applications.map(({ clientId, name, permissions, unlabelledCount }) => ({
        clientId,
        name,
        labels: permissions.map(({ label }) => label),
        unlabelledCount,
      }))).toEqual([
        { clientId: "skymail", name: "SkyMail", labels: ["Kendi kulüp adresin", "Ortak kutu ve kulüp adresleri"], unlabelledCount: 0 },
        { clientId: "skycloud", name: "SkyCloud", labels: ["SkyCloud’a giriş", "SkyCloud yöneticisi"], unlabelledCount: 0 },
        { clientId: "place", name: "YıldızPlace", labels: ["Yönetici", "Moderatör"], unlabelledCount: 0 },
        { clientId: "cloudflare-zero-trust", name: "Kulüp iç araçları", labels: ["İç araçlara giriş"], unlabelledCount: 0 },
      ]);
    });

    it("words DK's reading roles as reading, never as managing", () => {
      // Every role e-skylab-keycloak seeds to DK (reconcile-account-center.sh, site-editor-grants.sh).
      const sites = ["frontend-main", "frontend-arge", "frontend-artlab", "frontend-yildizjam", "frontend-skydays"];
      const model = buildPermissionsViewModel({
        groups: [group("/UYELER/DK")],
        authorization: {
          core: ["global:read", "audit:read", "url:access"],
          skymail: ["skymail:read"],
          forms: ["skyforms:access", "skyforms:read-all"],
          skynotify: ["skynotify:access", "skynotify:mails:read", "skynotify:system-mails:read", "skynotify:audit:read"],
          admin: ["content:read"],
          ...Object.fromEntries(sites.map((site) => [site, ["content:read"]])),
        },
      });
      const visible = [
        ...model.privileges.flatMap(({ label, description }) => [label, description]),
        ...model.applications.flatMap(({ name, description, permissions }) => [
          name === "Yönetim paneli" ? "" : name,
          description ?? "",
          ...permissions.flatMap(({ label, description: detail }) => [label, detail]),
        ]),
      ].join("\n");
      expect(visible.toLocaleLowerCase("tr-TR")).not.toMatch(/yönet/);
      expect(model.privileges).toEqual([{
        kind: "audit",
        label: "Denetim Kurulu",
        description: expect.stringContaining("okuyabilirsin; değiştiremezsin"),
      }]);
      expect(model.privileges[0]?.description).not.toContain("yönet");
      for (const application of model.applications) expect(application.unlabelledCount).toBe(0);
      expect(model.applications.map(({ clientId }) => clientId)).toEqual([
        "core", "admin", "forms", "skynotify", "skymail", ...[...sites].sort(),
      ]);
      const skymail = model.applications.find(({ clientId }) => clientId === "skymail");
      expect(skymail?.permissions).toEqual([
        { code: "skymail:read", label: "Salt okur denetim", description: expect.stringContaining("hiçbir şeyi değiştiremezsin") },
      ]);
    });

    it("names SkyApp's CMS roles, which a main site editor holds through frontend-main", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: { skyapp: ["cms:access", "client:admin", "content:read", "content:write"] },
      });
      expect(model.applications).toEqual([expect.objectContaining({
        clientId: "skyapp",
        name: "SkyApp",
        unlabelledCount: 0,
        permissions: [
          expect.objectContaining({ code: "cms:access", label: "Uygulamadan içerik düzenleme" }),
          expect.objectContaining({ code: "client:admin", label: "Bütün ekip sayfaları" }),
        ],
      })]);
    });

    it("labels every role e-skylab-keycloak seeds to ADMIN and YK", () => {
      const model = buildPermissionsViewModel({
        groups: [group("/UYELER/YK")],
        authorization: {
          core: [
            "event:manage", "season:manage", "ticket:manage", "ticket:validate", "competitor:manage",
            "competition:manage", "media:manage", "media:private:read", "certificate:manage", "users:manage",
            "groups:manage", "github:activity:read", "news:approve", "news:manage", "subject-request:manage",
            "workspace:manage", "url:moderator", "url:access", "audit:read",
          ],
          forms: ["skyforms:access", "skyforms:*", "skyforms:form:manage", "skyforms:response:manage", "skyforms:feedback:manage"],
          skynotify: [
            "skynotify:system-mails:read", "skynotify:suppressions:manage", "skynotify:unsubscribes:reactivate",
            "skynotify:access", "skynotify:templates:read", "skynotify:lists:read", "skynotify:mails:read",
            "skynotify:mails:send", "skynotify:mails:write", "skynotify:mails:approve",
          ],
          admin: ["content:read", "content:write"],
        },
      });
      for (const application of model.applications) {
        expect({ clientId: application.clientId, unlabelled: application.unlabelledCount })
          .toEqual({ clientId: application.clientId, unlabelled: 0 });
      }
      expect(model.applications.find(({ clientId }) => clientId === "admin")?.name).toBe("Yönetim paneli");
    });

    it("counts unknown roles of a known application without labelling them", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: { core: ["events:write", "url:create"], superadmin: ["superadmin:beta"] },
      });
      expect(model.applications).toEqual([
        expect.objectContaining({ clientId: "core", unlabelledCount: 1, permissions: [expect.objectContaining({ code: "url:create" })] }),
        expect.objectContaining({ clientId: "admin", name: "Yönetim paneli", unlabelledCount: 1, permissions: [] }),
      ]);
      expect(JSON.stringify(model.applications)).not.toContain("events:write");
      expect(model.technical.roles).toContainEqual({ clientId: "core", code: "events:write" });
      expect(model.technical.roles).toContainEqual({ clientId: "superadmin", code: "superadmin:beta" });
    });

    it("keeps roles of unknown applications in the technical section only", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: { skylapp: ["skylapp:access"], "sky-app": [] },
      });
      expect(model.applications).toEqual([]);
      expect(model.technical.roles).toEqual([{ clientId: "skylapp", code: "skylapp:access" }]);
    });

    it("drops Keycloak's own client roles entirely", () => {
      const model = buildPermissionsViewModel({
        groups: [],
        authorization: {
          account: ["manage-account", "view-profile", "manage-account-links"],
          "realm-management": ["view-users"],
          broker: ["read-token"],
        },
      });
      expect(model.applications).toEqual([]);
      expect(model.technical.roles).toEqual([]);
    });
  });

  it("never carries realm roles or group role mappings from the pinned fixture", () => {
    const groups = parseGroups(groupsFixture);
    const model = buildPermissionsViewModel({ groups, authorization: { core: ["url:create"] } });
    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain("member-of-weblab");
    expect(serialized).not.toContain("private-realm-role");
    expect(serialized).not.toContain("private-client-role");
    expect(serialized).not.toContain("team.weblab");
    expect(model.technical.groupPaths).toEqual(["/ARGE/WEBLAB", "/ARGE/WEBLAB/LIDERLER", "/UYELER"]);
  });
});

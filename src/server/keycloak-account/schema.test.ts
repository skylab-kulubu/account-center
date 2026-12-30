// @vitest-environment node

import { describe, expect, it } from "vitest";
import credentialsFixture from "../../../tests/fixtures/keycloak-26.7.4-account-credentials.json";
import devicesFixture from "../../../tests/fixtures/keycloak-26.7.4-account-devices.json";
import offlineDevicesFixture from "../../../tests/fixtures/keycloak-26.7.4-account-devices-offline.json";
import groupsFixture from "../../../tests/fixtures/keycloak-26.7.4-account-groups.json";
import profileFixture from "../../../tests/fixtures/keycloak-26.7.4-account-profile.json";
import {
  KeycloakAccountContractError,
  parseAuthenticationSummary,
  parseCredentialInventory,
  parseDeviceSessions,
  parseGroups,
  parseProfile,
} from "@/server/keycloak-account/schema";


describe("Keycloak 26.7.4 Account REST contract", () => {
  it("keeps the identity fields, the pinned attributes, and the evaluated profile metadata", () => {
    const profile = parseProfile(profileFixture);
    expect(profile).toMatchObject({
      username: "account-fixture",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "account-fixture@example.invalid",
      emailVerified: true,
      attributes: {
        schoolEmail: "ada@std.yildiz.edu.tr",
        personalEmail: "ada-personal@example.invalid",
        clubEmail: null,
        skyNumber: "SKY-0000042",
        department: "Bilgisayar Mühendisliği",
        university: "Yıldız Teknik Üniversitesi",
      },
    });
    expect(Object.keys(profile.attributes).sort()).toEqual([
      "clubEmail",
      "department",
      "personalEmail",
      "schoolEmail",
      "skyNumber",
      "university",
    ]);
    expect(profile.attributeMetadata.map((attribute) => attribute.name)).toEqual([
      "username",
      "email",
      "firstName",
      "lastName",
      "schoolEmail",
      "personalEmail",
      "skyNumber",
      "department",
      "university",
      "skyMail",
      "usernameChangedAt",
    ]);
    expect(profile.attributeMetadata.find((attribute) => attribute.name === "schoolEmail")).toEqual({
      name: "schoolEmail",
      displayName: "Okul e-postası",
      required: false,
      readOnly: true,
      validators: { email: {} },
      annotations: { inputType: "text" },
    });
    expect(profile.attributeMetadata.find((attribute) => attribute.name === "username")).toMatchObject({
      readOnly: true,
      required: true,
      validators: { length: { min: 3, max: 255 } },
      annotations: {},
    });
    const serialized = JSON.stringify(profile);
    for (const dropped of ["legacy-skymail", "usernameChangedAt\":[", "\"locale\"", "11111111-1111", "defaultValue", "\"group\""]) {
      expect(serialized).not.toContain(dropped);
    }
  });

  it("nulls missing pinned attributes and metadata without inventing values", () => {
    const profile = parseProfile({
      username: "minimal",
      emailVerified: false,
      attributes: { schoolEmail: [" ada@std.yildiz.edu.tr "], skyNumber: [] },
    });
    expect(profile).toEqual({
      username: "minimal",
      firstName: null,
      lastName: null,
      email: null,
      emailVerified: false,
      attributes: {
        schoolEmail: "ada@std.yildiz.edu.tr",
        personalEmail: null,
        clubEmail: null,
        skyNumber: null,
        department: null,
        university: null,
      },
      attributeMetadata: [],
    });
    expect(parseProfile({ ...profileFixture, userProfileMetadata: null }).attributeMetadata).toEqual([]);
  });

  it("reads the read-only Club e-mail SkyMail gave the person", () => {
    const profile = parseProfile({
      username: "club",
      emailVerified: true,
      attributes: { clubEmail: [" ada.lovelace@yildizskylab.com "] },
    });
    expect(profile.attributes.clubEmail).toBe("ada.lovelace@yildizskylab.com");
  });

  it("fails closed on drifted profile metadata", () => {
    const metadata = () => structuredClone(profileFixture.userProfileMetadata);
    const withAttribute = (attribute: Record<string, unknown>) => ({
      ...profileFixture,
      userProfileMetadata: { ...metadata(), attributes: [attribute] },
    });
    const base = profileFixture.userProfileMetadata.attributes[4]!;
    for (const drifted of [
      { ...base, futureField: true },
      { ...base, name: "" },
      { ...base, required: "yes" },
      { ...base, readOnly: null },
      { ...base, validators: ["email"] },
      { ...base, validators: { email: "configured" } },
      { ...base, annotations: "inputType=text" },
      { ...base, annotations: { inputType: () => "text" } },
      { ...base, displayName: 42 },
    ]) {
      expect(() => parseProfile(withAttribute(drifted))).toThrow(KeycloakAccountContractError);
    }
    expect(() => parseProfile({ ...profileFixture, userProfileMetadata: { attributes: "none" } }))
      .toThrow(KeycloakAccountContractError);
    expect(() => parseProfile({ ...profileFixture, userProfileMetadata: { ...metadata(), extra: true } }))
      .toThrow(KeycloakAccountContractError);
    const duplicated = withAttribute(base);
    duplicated.userProfileMetadata.attributes.push(base);
    expect(() => parseProfile(duplicated)).toThrow(KeycloakAccountContractError);
    const oversized = {
      ...profileFixture,
      userProfileMetadata: {
        ...metadata(),
        attributes: Array.from({ length: 65 }, (_, index) => ({ ...base, name: `attribute-${index}` })),
      },
    };
    expect(() => parseProfile(oversized)).toThrow(KeycloakAccountContractError);
  });

  it("reduces credential metadata to configuration status without IDs or data", () => {
    const summary = parseAuthenticationSummary(credentialsFixture);
    expect(summary).toEqual({
      passwordConfigured: true,
      otpConfigured: false,
      passkeyCount: 1,
    });
    expect(JSON.stringify(summary)).not.toContain("credential-");
    expect(JSON.stringify(summary)).not.toContain("credentialData");
  });

  it("keeps the owned credential inventory server-side for AIA verification", () => {
    const inventory = parseCredentialInventory(credentialsFixture);
    expect(inventory.summary.passkeyCount).toBe(1);
    expect(inventory.credentials).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "credential-passkey-one",
        type: "webauthn-passwordless",
        label: "MacBook Touch ID",
        removeable: true,
      }),
    ]));
    expect(JSON.stringify(inventory)).not.toContain("credentialData");
    expect(JSON.stringify(inventory)).not.toContain("private");
  });

  it("lists the sessions of every device with the device's own details", () => {
    const sessions = parseDeviceSessions(devicesFixture);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({
      id: "session-current-id",
      browser: "Chrome/140.0",
      current: true,
      device: { operatingSystem: "macOS", mobile: false },
    });
    expect(sessions[1]).toMatchObject({
      id: "session-other-id",
      device: { name: "iPhone", mobile: true },
    });
    expect(JSON.stringify(sessions)).not.toContain("203.0.113.42");
    expect(JSON.stringify(sessions)).not.toContain("198.51.100.12");
    expect(JSON.stringify(sessions)).not.toContain("clients");
  });

  it("lists a session SkyApp keeps offline under the app's name", () => {
    const sessions = parseDeviceSessions(offlineDevicesFixture);
    expect(sessions.find((session) => session.id === "session-skyapp-only-id")).toMatchObject({
      app: "SkyApp",
      browser: null,
      current: false,
      device: { name: "iPhone", mobile: true },
    });
    expect(sessions.find((session) => session.current)?.app).toBeUndefined();
  });

  it("makes one row of an online and an offline session with the same ID", () => {
    const sessions = parseDeviceSessions(offlineDevicesFixture);
    expect(sessions.map((session) => session.id)).toEqual([
      "session-current-id",
      "session-shared-id",
      "session-skyapp-only-id",
    ]);
    expect(sessions[1]).toMatchObject({
      app: "SkyApp",
      browser: "Chrome Mobile/140.0",
      current: false,
      lastAccessAt: new Date(1_789_861_000 * 1_000).toISOString(),
    });
  });

  it.each(["first", "last"])("keeps the current session when its offline twin comes %s", (place) => {
    const [mac, , android] = structuredClone(offlineDevicesFixture);
    const [online, offline] = android!.sessions;
    const current = { ...online!, current: true };
    const pair = place === "first" ? [offline!, current] : [current, offline!];
    const sessions = parseDeviceSessions([{ ...android!, sessions: pair }]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      app: "SkyApp",
      browser: "Chrome Mobile/140.0",
      current: true,
      expiresAt: new Date(online!.expires * 1_000).toISOString(),
    });
    expect(() => parseDeviceSessions([mac, { ...android!, sessions: pair }])).toThrow(KeycloakAccountContractError);
  });

  it("keeps group identity, path, and attributes but drops group role mappings", () => {
    const groups = parseGroups(groupsFixture);
    expect(groups).toEqual([
      {
        id: "5b7c0f6e-0d6a-4e0e-9f2f-000000000001",
        name: "UYELER",
        path: "/UYELER",
        attributes: { display_name_tr: ["Üyeler"] },
      },
      {
        id: "5b7c0f6e-0d6a-4e0e-9f2f-000000000002",
        name: "WEBLAB",
        path: "/ARGE/WEBLAB",
        attributes: { display_name_tr: ["WebLab"], team_slug: ["weblab"] },
      },
      {
        id: "5b7c0f6e-0d6a-4e0e-9f2f-000000000003",
        name: "LIDERLER",
        path: "/ARGE/WEBLAB/LIDERLER",
        attributes: {},
      },
    ]);
    const serialized = JSON.stringify(groups);
    for (const dropped of ["private-realm-role", "private-client-role", "team.weblab", "parentId", "Web ve platform"]) {
      expect(serialized).not.toContain(dropped);
    }
    expect(parseGroups([])).toEqual([]);
  });

  it("fails closed on drifted or ambiguous group payloads", () => {
    const group = groupsFixture[0]!;
    for (const drifted of [
      [{ ...group, futureField: 1 }],
      [{ ...group, id: "" }],
      [{ ...group, path: "UYELER" }],
      [{ ...group, attributes: { display_name_tr: "Üyeler" } }],
      [{ ...group, attributes: JSON.parse('{"__proto__":["x"]}') as unknown }],
      [group, group],
      Array.from({ length: 257 }, (_, index) => ({ ...group, id: `group-${index}`, path: `/G${index}` })),
      { groups: [group] },
    ]) {
      expect(() => parseGroups(drifted)).toThrow(KeycloakAccountContractError);
    }
  });

  it("fails closed on unknown fields, leaked secrets, or an ambiguous current session", () => {
    expect(() => parseProfile({ ...profileFixture, phoneNumber: "+900000000000" }))
      .toThrow(KeycloakAccountContractError);
    const credentials = structuredClone(credentialsFixture) as unknown as Array<{
      userCredentialMetadatas: Array<{ credential: Record<string, unknown> }>;
    }>;
    credentials[0]!.userCredentialMetadatas[0]!.credential.secretData = "must-never-arrive";
    expect(() => parseAuthenticationSummary(credentials)).toThrow(KeycloakAccountContractError);
    const duplicateCurrent = structuredClone(devicesFixture);
    duplicateCurrent[1]!.sessions[0]!.current = true;
    expect(() => parseDeviceSessions(duplicateCurrent)).toThrow(KeycloakAccountContractError);
    const missingCurrent = structuredClone(devicesFixture);
    missingCurrent[0]!.sessions[0]!.current = false;
    expect(() => parseDeviceSessions(missingCurrent)).toThrow(KeycloakAccountContractError);
  });

  it("keeps the explicit empty-session state separate from current-session drift", () => {
    expect(parseDeviceSessions([])).toEqual([]);
  });
});

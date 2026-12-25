import { describe, expect, it } from "vitest";
import { applicationCatalog, siteRoleCatalog } from "@/config/permission-catalog";

describe("the permission catalog's wording", () => {
  it("says üye only of a team: elsewhere it is the paid yearly membership", () => {
    const texts = [
      ...applicationCatalog.flatMap(({ description, roles }) => [
        description,
        ...Object.values(roles).flatMap((role) => [role.label, role.description]),
      ]),
      ...Object.values(siteRoleCatalog).flatMap((role) => [role.label, role.description]),
    ];
    const ofMembers = texts.filter((text) => /(^|[^\p{L}])üye/iu.test(text.toLocaleLowerCase("tr-TR")));
    expect(ofMembers.length).toBeGreaterThan(0);
    expect(ofMembers.filter((text) => !/ekip/iu.test(text))).toEqual([]);
  });
});

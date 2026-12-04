// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  checkEmailAddress,
  checkEmailCode,
  clubDomainAddressMessage,
  EMAIL_CODE_LIFETIME_SECONDS,
  emailAddressMessage,
  emailCodeMessage,
  isEmailCodeAttempts,
  isEmailCodeSeconds,
  isClubDomainAddress,
  isPrimaryEmailChoice,
  isSchoolDomainAddress,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_EMAIL_CODE_ATTEMPTS,
  schoolDomainAddressMessage,
  secondsLeftUntil,
} from "@/lib/email-fields";

describe("e-mail address rule", () => {
  it("trims and lower-cases the way the SPI stores the address", () => {
    expect(checkEmailAddress("  Ada.Lovelace@Example.COM ")).toEqual({ ok: true, value: "ada.lovelace@example.com" });
    const longest = `${"a".repeat(MAX_EMAIL_ADDRESS_LENGTH - "@example.com".length)}@example.com`;
    expect(checkEmailAddress(longest)).toEqual({ ok: true, value: longest });
  });

  it("refuses what is obviously not an address, leaving the rest to Keycloak's validator", () => {
    for (const value of ["", "   ", "ada.example.com", "ada lovelace@example.com", "ada@", "@example.com", `a${"a".repeat(254)}@x.y`, 42, null, undefined]) {
      expect(checkEmailAddress(value)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(emailAddressMessage).toBe("Geçerli bir e-posta adresi gir.");
  });
});

describe("school-domain rule", () => {
  it("knows a YTÜ address (yildiz.edu.tr and its subdomains), which can never be the personal e-mail", () => {
    for (const address of ["ada@yildiz.edu.tr", "ada@std.yildiz.edu.tr", "ada@ce.std.yildiz.edu.tr", "a@b@std.yildiz.edu.tr", "ada@yildiz.edu.tr.", "ada@std.yildiz.edu.tr.."]) {
      expect(isSchoolDomainAddress(address)).toBe(true);
    }
    for (const address of ["ada@example.com", "ada@notyildiz.edu.tr", "ada@yildiz.edu.tr.example.com", "yildiz.edu.tr@example.com", "ada@edu.tr", "ada"]) {
      expect(isSchoolDomainAddress(address)).toBe(false);
    }
    expect(schoolDomainAddressMessage).toBe("Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.");
  });

  it("knows club addresses and their subdomains, like the SPI's email_club_domain", () => {
    for (const address of ["ada.lovelace@yildizskylab.com", "Ada@YildizSkyLab.COM", "ada@mail.yildizskylab.com", "ada@yildizskylab.com."]) {
      expect(isClubDomainAddress(address)).toBe(true);
    }
    for (const address of ["ada@example.com", "ada@notyildizskylab.com", "ada@yildizskylab.com.example.com", "ada@yildizskylab.com.tr", "yildizskylab.com@example.com", "ada@std.yildiz.edu.tr", "ada"]) {
      expect(isClubDomainAddress(address)).toBe(false);
    }
    expect(clubDomainAddressMessage).toBe("Kulüp adresleri kişisel e-posta olamaz.");
  });
});

describe("e-mail code rule", () => {
  it("drops the spaces a copy from the mail inserts and requires exactly six digits", () => {
    expect(checkEmailCode("123 456")).toEqual({ ok: true, value: "123456" });
    expect(checkEmailCode(" 12 34 56\t")).toEqual({ ok: true, value: "123456" });
    for (const value of ["12345", "1234567", "12a456", "", "١٢٣٤٥٦", 123456, null]) {
      expect(checkEmailCode(value)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(emailCodeMessage).toBe("Doğrulama kodu 6 rakamdan oluşur.");
  });

  it("bounds the tries a wrong code reports", () => {
    expect([0, 1, 5, MAX_EMAIL_CODE_ATTEMPTS].every(isEmailCodeAttempts)).toBe(true);
    expect([-1, 1.5, "4", MAX_EMAIL_CODE_ATTEMPTS + 1, Number.NaN, null].some(isEmailCodeAttempts)).toBe(false);
  });
});

describe("primary choice", () => {
  it("is the school or the personal address and nothing else", () => {
    expect(isPrimaryEmailChoice("school")).toBe(true);
    expect(isPrimaryEmailChoice("personal")).toBe(true);
    for (const value of ["none", "School", "", 1, null]) expect(isPrimaryEmailChoice(value)).toBe(false);
  });
});

describe("seconds left on a code", () => {
  const now = Date.parse("2026-09-23T00:00:00Z");

  it("counts whole seconds to the deadline on the caller's clock", () => {
    expect(secondsLeftUntil("2026-09-23T00:09:59.200Z", now)).toBe(600);
    expect(secondsLeftUntil("2026-09-23T00:04:00Z", now)).toBe(240);
    expect(secondsLeftUntil("2026-09-23T00:00:00Z", now)).toBe(0);
    expect(secondsLeftUntil("2026-09-22T23:59:00Z", now)).toBe(0);
  });

  it("accepts only whole seconds within the code's life as the BFF reports them", () => {
    expect([0, 1, 600].every(isEmailCodeSeconds)).toBe(true);
    expect([-1, 601, 1.5, "600", null].some(isEmailCodeSeconds)).toBe(false);
  });

  it("never reports more than the ten minutes a code lives, nor anything for a malformed instant", () => {
    expect(EMAIL_CODE_LIFETIME_SECONDS).toBe(600);
    expect(secondsLeftUntil("2026-09-23T01:00:00Z", now)).toBe(EMAIL_CODE_LIFETIME_SECONDS);
    expect(secondsLeftUntil("soon", now)).toBe(0);
  });
});

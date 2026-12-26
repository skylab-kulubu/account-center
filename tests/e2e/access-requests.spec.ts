import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { seedAuthenticatedSession } from "./auth-session";
import { escapeFrom, expect, test } from "./browser-test";

/**
 * Asking to join a Team end to end against the mock core: the list, the
 * request, a refusal, taking it back, and no trace while core serves none.
 */

const baseUrl = "https://127.0.0.1:3100";
const mockCoreUrl = `https://127.0.0.1:${process.env.E2E_MOCK_CORE_PORT ?? "3101"}`;

/** A `realm-` subject: the mock realm serves the groups Yetkiler reads first. */
async function installSession(context: BrowserContext, label: string, subject?: string) {
  const fixture = await seedAuthenticatedSession(`realm-${label}`, { contractToken: true, ...(subject ? { subject } : {}) });
  await context.addCookies([
    { name: "__Host-sky-account", value: fixture.handle, url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" },
  ]);
  return fixture;
}

async function expectSound(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations).toEqual([]);
}

test("the person asks to join a Team, is refused by another, and takes the request back", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  if (testInfo.project.name === "mobile") await page.setViewportSize({ width: 375, height: 812 });
  const fixture = await installSession(context, `access-requests-${testInfo.project.name}-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const state = `${mockCoreUrl}/__e2e/access-requests/${encodeURIComponent(fixture.subject)}`;
  const target = (path: string, tr: string, more = {}) =>
    ({ id: randomUUID(), code: path.split("/").at(-1), path, displayName: { tr }, state: "requestable", ...more });
  const web = target("/UYELER/ARGE/WEBLAB", "Web Geliştirme");
  const ai = target("/UYELER/ARGE/YAPAYZEKA", "Yapay Zeka ve Veri Bilimi Araştırma Laboratuvarı");
  try {
    await inspector.put(state, {
      data: {
        targets: [
          target("/UYELER/ARGE", "Araştırma Geliştirme", { state: "member" }),
          web,
          ai,
          target("/UYELER/SKYDAYS", "SKYDAYS", { requestableFrom: "2099-01-22T10:00:00Z" }),
        ],
        requests: [{
          id: randomUUID(), groupId: randomUUID(), teamName: "GAMELAB", status: "denied",
          createdAt: "2026-12-01T09:00:00Z", expiresAt: "2026-12-15T20:59:59Z", finishedAt: "2026-12-02T09:00:00Z",
        }],
        refuse: { [ai.id]: { status: 429, code: "access_request_cooldown" } },
      },
    });
    await page.goto("/permissions");
    const section = page.getByRole("region", { name: "Ekip taleplerim" });
    await expect(section.getByRole("listitem").first()).toContainText("Reddedildi");
    await expectSound(page);

    await section.getByRole("button", { name: "Ekibe katıl" }).click();
    const list = page.getByRole("dialog", { name: "Ekibe katıl" });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(list.getByText("Yeniden talep için: 22.01.2099")).toBeVisible();
    await expect(list.getByRole("list").getByRole("button")).toHaveCount(2);
    await expectSound(page);

    await list.getByRole("button", { name: /^YAPAYZEKA/ }).click();
    const refused = page.getByRole("dialog", { name: /^YAPAYZEKA/ });
    await refused.getByRole("button", { name: "Katılmak istiyorum" }).click();
    await expect(refused.getByRole("alert")).toContainText("Bu ekibe 30 gün içinde yeniden talep gönderemezsin.");
    await expectSound(page);
    await refused.getByRole("button", { name: "Geri" }).click();

    await list.getByRole("button", { name: /^WEBLAB/ }).click();
    const form = page.getByRole("dialog", { name: /^WEBLAB/ });
    await expect(form.getByRole("textbox")).toBeFocused();
    await form.getByRole("textbox").fill("React yazıyorum.");
    await form.getByRole("button", { name: "Geri" }).click();
    await list.getByRole("button", { name: /^WEBLAB/ }).click();
    await expect(form.getByRole("textbox")).toHaveValue("React yazıyorum.");
    await form.getByRole("button", { name: "Katılmak istiyorum" }).dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Talebin gönderildi: WEBLAB · Web Geliştirme" })).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await (await inspector.get(state)).json()).asked).toEqual([
      { groupId: ai.id },
      { groupId: web.id, justification: "React yazıyorum." },
    ]);
    await expectSound(page);

    await section.getByRole("button", { name: "WEBLAB Bekliyor" }).click();
    const waiting = page.getByRole("dialog", { name: "WEBLAB" });
    await expect(waiting.getByText("06.01.2099")).toBeVisible();
    await expect(waiting.getByText("React yazıyorum.")).toBeVisible();
    await expectSound(page);
    await waiting.getByRole("button", { name: "Talebi geri çek" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Talep geri çekildi: WEBLAB" })).toBeFocused();
    await expect(section.getByRole("listitem").first()).toContainText("Geri çekildi");
    await expect(section.getByRole("button")).toHaveCount(1);
  } finally {
    await inspector.dispose();
  }
});

test("what the person wrote outlives the session, for them only", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  const label = `access-draft-${testInfo.project.name}-${testInfo.retry}`;
  const ada = await installSession(context, label);
  const text = "Üç yıldır React yazıyorum.";
  const target = (code: string) =>
    ({ id: randomUUID(), code, path: `/UYELER/${code}`, displayName: { tr: code }, state: "requestable" });
  const [web, ai] = [target("WEBLAB"), target("YAPAYZEKA")];
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const stateOf = (subject: string) => `${mockCoreUrl}/__e2e/access-requests/${encodeURIComponent(subject)}`;
  const kept = () => page.evaluate(() => JSON.stringify(Object.values(sessionStorage)));
  /** The cookie is gone and `/login` shows its page: the real login would leave for Keycloak. */
  const endSession = async () => {
    await context.clearCookies();
    await context.addCookies([
      { name: "__Host-sky-account-login-hop", value: "1", url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" },
    ]);
  };
  const expectLogin = async () => {
    await expect(page).toHaveURL(`${baseUrl}/login?returnTo=%2Fpermissions`);
    await expect(page.getByRole("link", { name: "SKY LAB ile giriş yap" })).toBeVisible();
    expect(JSON.stringify(await context.cookies())).not.toContain("React");
  };
  const form = (code: string) => page.getByRole("dialog", { name: code });
  const openForm = async (code: string) => {
    await page.getByRole("button", { name: "Ekibe katıl" }).click();
    await page.getByRole("dialog", { name: "Ekibe katıl" }).getByRole("button", { name: code }).click();
    await expect(form(code).getByRole("textbox")).toBeFocused();
  };
  try {
    await inspector.put(stateOf(ada.subject), { data: { targets: [web, ai] } });
    await page.goto("/permissions");
    await openForm("WEBLAB");
    await form("WEBLAB").getByRole("textbox").fill(text);

    // The session is over when the person sends it
    await endSession();
    await form("WEBLAB").getByRole("button", { name: "Katılmak istiyorum" }).click();
    await expectLogin();

    // The same person again: the form as it was, and nothing sent by itself
    await installSession(context, label, ada.subject);
    await page.goto("/permissions");
    await expect(form("WEBLAB").getByRole("textbox")).toHaveValue(text);
    expect((await (await inspector.get(stateOf(ada.subject))).json()).asked).toEqual([]);
    await expectSound(page);
    await form("WEBLAB").getByRole("button", { name: "Katılmak istiyorum" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Talebin gönderildi: WEBLAB" })).toBeVisible();
    expect((await (await inspector.get(stateOf(ada.subject))).json()).asked).toEqual([{ groupId: web.id, justification: text }]);
    expect(await kept()).not.toContain("React");

    // Opened by itself and closed: the focus goes to the row, and the text is forgotten
    await openForm("YAPAYZEKA");
    await form("YAPAYZEKA").getByRole("textbox").fill(text);
    await page.reload();
    await expect(form("YAPAYZEKA").getByRole("textbox")).toHaveValue(text);
    await escapeFrom(page.getByRole("dialog"));
    await expect(page.getByRole("button", { name: "Ekibe katıl" })).toBeFocused();
    expect(await kept()).not.toContain("React");

    // The session is over when the person comes back to the window
    await openForm("YAPAYZEKA");
    await form("YAPAYZEKA").getByRole("textbox").fill(text);
    await endSession();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expectLogin();
    expect(await kept()).toContain("React");

    // Somebody else signs in in this tab
    const deniz = await installSession(context, `${label}-other`);
    await inspector.put(stateOf(deniz.subject), { data: { targets: [target("WEBLAB"), ai] } });
    await page.goto("/permissions");
    await expect(page.getByRole("button", { name: "Ekibe katıl" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await kept()).not.toContain("React");
    await openForm("YAPAYZEKA");
    await expect(form("YAPAYZEKA").getByRole("textbox")).toHaveValue("");
  } finally {
    await inspector.dispose();
  }
});

test("while core serves no access requests Yetkiler does not name them", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  await installSession(context, `access-requests-off-${testInfo.project.name}-${testInfo.retry}`);
  const asked = page.waitForResponse((response) => response.url().endsWith("/api/account/access-requests"));
  await page.goto("/permissions");
  expect((await asked).status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Yetkiler" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Ekiplerim" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/talep|Ekibe katıl/i);
});

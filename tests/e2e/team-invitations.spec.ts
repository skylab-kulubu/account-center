import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { seedAuthenticatedSession } from "./auth-session";

/**
 * Team invitations end to end against the mock core: the overview's notice,
 * joining and declining on /davetler, no trace while core serves none, and
 * the mail's decline page, which must not decline by being opened.
 */

const baseUrl = "https://127.0.0.1:3100";
const mockCoreUrl = `https://127.0.0.1:${process.env.E2E_MOCK_CORE_PORT ?? "3101"}`;

async function installSession(context: BrowserContext, label: string) {
  const fixture = await seedAuthenticatedSession(label, { contractToken: true });
  await context.addCookies([
    { name: "__Host-sky-account", value: fixture.handle, url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" },
  ]);
  return fixture;
}

async function expectFits(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations).toEqual([]);
}

test("a waiting invitation is on the overview; the person joins one Team and declines another", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  if (testInfo.project.name === "mobile") await page.setViewportSize({ width: 375, height: 812 });
  const fixture = await installSession(context, `invitations-${testInfo.project.name}-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const state = `${mockCoreUrl}/__e2e/invitations/${encodeURIComponent(fixture.subject)}`;
  const createdAt = new Date().toISOString();
  const expiresAt = "2099-01-06T20:59:59Z";
  const [web, game, old] = [randomUUID(), randomUUID(), randomUUID()];
  try {
    await inspector.put(state, {
      data: {
        items: [
          { id: web, teamName: "Yapay Zeka ve Veri Bilimi Araştırma Laboratuvarı", inviterName: "Ada Lovelace", createdAt, expiresAt },
          { id: game, teamName: "GAMELAB", inviterName: "", createdAt, expiresAt },
          { id: old, teamName: "MOBILAB", inviterName: "Grace Hopper", createdAt, expiresAt },
        ],
        refuse: { [old]: "expired" },
      },
    });
    await page.goto("/");
    await expect(page.getByText("3 ekip davetin var.")).toBeVisible();
    await expectFits(page);
    await page.getByRole("link", { name: "Davetleri gör" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Ekip davetleri" })).toBeVisible();
    const list = page.getByRole("list", { name: "Ekip davetleri" });
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(list.getByText("Son gün: 06.01.2099")).toHaveCount(3);
    await expectFits(page);
    await expectAccessible(page);

    await page.getByRole("button", { name: /^Katıl: Yapay Zeka/ }).dblclick();
    await expect(page.getByText("Ekibe katıldın.")).toBeFocused();
    await page.getByRole("button", { name: "Reddet: GAMELAB" }).click();
    await expect(page.getByText("Davet reddedildi.")).toBeFocused();
    await page.getByRole("button", { name: "Katıl: MOBILAB" }).click();
    await expect(page.getByText("Bu davetin süresi doldu.")).toBeFocused();
    // The refresh after joining took no answered row away
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expectFits(page);
    await expectAccessible(page);
    expect((await (await inspector.get(state)).json()).answers).toEqual([
      { id: web, action: "accept" },
      { id: game, action: "decline" },
      { id: old, action: "accept" },
    ]);

    // Away and back in the same document: an answered invitation does not come back with its buttons
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Ekip davetleri" })).toHaveCount(0);
    await page.goForward();
    await expect(page.getByRole("heading", { level: 1, name: "Ekip davetleri" })).toBeVisible();
    await expect(page.getByRole("button", { name: /(Katıl|Reddet): (Yapay|GAMELAB)/ })).toHaveCount(0);

    await inspector.put(state, { data: { items: [] } });
    await page.goto("/davetler");
    await expect(page.getByText("Bekleyen davetin yok")).toBeVisible();
    await expect(page.getByRole("link", { name: "E-posta adreslerin" })).toHaveAttribute("href", "/email");
    await expectFits(page);
  } finally {
    await inspector.dispose();
  }
});

test("while core serves no invitations nothing names them", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  await installSession(context, `invitations-off-${testInfo.project.name}-${testInfo.retry}`);
  const asked = page.waitForResponse((response) => response.url().endsWith("/api/account/invitations"));
  await page.goto("/");
  expect(await (await asked).json()).toEqual({ waiting: 0 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/davet/i);
  await expect(page.locator('a[href*="davet"]')).toHaveCount(0);

  // The section's loading.tsx is already streaming, so the not-found page comes with a 200
  await page.goto("/davetler");
  await expect(page.locator("body")).toContainText("404", { useInnerText: true });
  await expect(page.getByRole("heading", { name: "Ekip davetleri" })).toHaveCount(0);
});

test("the mail's link declines by the button alone, without a sign-in, and gives its key to no one else", async ({ page, playwright }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  if (testInfo.project.name === "mobile") await page.setViewportSize({ width: 375, height: 812 });
  const key = randomBytes(32).toString("base64url");
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const calls = async () => (await (await inspector.get(`${mockCoreUrl}/__e2e/invitation-declines/${key}`)).json()).calls;
  const requests: { url: string; referer?: string; body: string | null }[] = [];
  page.on("request", (request) => requests.push({ url: request.url(), referer: request.headers().referer, body: request.postData() }));
  try {
    const opened = await page.goto(`/davet/reddet#t=${key}`);
    expect(opened?.headers()).toMatchObject({ "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" });
    const button = page.getByRole("button", { name: "Daveti reddet" });
    // What a mail scanner does: open it and run its scripts, which enable the button
    await expect(button).toBeEnabled();
    expect(await calls()).toBe(0);
    await expectFits(page);
    await expectAccessible(page);

    await button.dblclick();
    await expect(page.getByRole("heading", { level: 1, name: "Davet reddedildi" })).toBeVisible();
    expect(await calls()).toBe(1);
    expect(page.url()).toBe(`${baseUrl}/davet/reddet`);
    await expectAccessible(page);

    expect(requests.filter(({ url }) => !url.startsWith(baseUrl) && !url.startsWith("data:"))).toEqual([]);
    expect(requests.filter(({ url, referer }) => url.split("#")[0]!.includes(key) || referer?.includes(key))).toEqual([]);
    expect(requests.filter(({ body }) => body?.includes(key)).map(({ url }) => url)).toEqual([`${baseUrl}/api/invitations/decline`]);

    await page.goto("/davet/reddet");
    await expect(page.getByRole("heading", { level: 1, name: "Bağlantı eksik" })).toBeVisible();
  } finally {
    await inspector.dispose();
  }
});

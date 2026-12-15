import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { seedAuthenticatedSession } from "./auth-session";

const baseUrl = "https://127.0.0.1:3100";

async function installSession(context: BrowserContext, label: string) {
  const fixture = await seedAuthenticatedSession(label);
  await context.addCookies([{
    name: "__Host-sky-account",
    value: fixture.handle,
    url: baseUrl,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    expires: Math.floor(Date.now() / 1_000) + 8 * 60 * 60,
  }]);
}

/** Lets the shell's first refresh rotate the handle before the page is scripted. */
async function gotoAuthenticatedPage(page: Page, url: string) {
  const refresh = page.waitForResponse((response) => response.url().endsWith("/api/auth/session/refresh"));
  await page.goto(url);
  expect((await refresh).status()).toBe(204);
  await page.waitForLoadState("networkidle");
}

// The side menu goes at 768 px and below; from 769 px it stays, with the phone's parts hidden.
test("the side menu and the phone layout split at 768 px, with narrower margins up to 860 px", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one pass over the widths is enough");
  await installSession(context, `phone-layout-widths-${testInfo.retry}`);
  await page.setViewportSize({ width: 800, height: 900 });
  await gotoAuthenticatedPage(page, "/");

  for (const width of [769, 800, 860]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator(".shell-nav")).toBeVisible();
    const phoneParts = page.locator("[data-phone-only]");
    expect(await phoneParts.count()).toBeGreaterThan(0);
    for (const part of await phoneParts.all()) await expect(part).toBeHidden();
    const padding = await page.locator("#main-content").evaluate((main) => getComputedStyle(main).paddingLeft);
    expect(padding, `${width}px`).toBe("24px");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px`).toBeLessThanOrEqual(1);
  }

  await page.setViewportSize({ width: 768, height: 900 });
  await expect(page.locator(".shell-nav")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Hesap ayarları" })).toBeVisible();
});

test("a deep link on a phone climbs back with the arrow, and the focus starts at each new page", async ({ context, page }, testInfo) => {
  // The focus moves with or without motion: the reduced-motion project runs it too
  test.skip(!["mobile", "reduced-motion"].includes(testInfo.project.name), "phone-width assertion");
  await page.setViewportSize({ width: 390, height: 844 });
  await installSession(context, `phone-layout-deep-link-${testInfo.project.name}-${testInfo.retry}`);
  await gotoAuthenticatedPage(page, "/delete-account");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const toSection = page.getByRole("main").locator(".page-header__back");
  await expect(toSection).toHaveAttribute("href", "/privacy");
  await toSection.click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.locator("#main-content")).toBeFocused();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const toHome = page.getByRole("main").locator(".page-header__back");
  await expect(toHome).toHaveAttribute("href", "/");
  await expect(toHome).toBeVisible();
  await toHome.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#main-content")).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Hesap ayarları" })).toBeVisible();
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { seedAuthenticatedSession } from "./auth-session";

/**
 * The yearly club membership end to end against the mock core: the strip over
 * every page for a team member who has not paid, gone on the next page after
 * the payment is recorded; the row on the club profile; and a core that is
 * off or slow, which holds no page back and shows nothing. The home page's
 * row needs Keycloak's account answers, which this run has none of; the
 * component tests cover it.
 */

const baseUrl = "https://127.0.0.1:3100";
const mockCoreUrl = `https://127.0.0.1:${process.env.E2E_MOCK_CORE_PORT ?? "3101"}`;

const year = { label: "2026–2027", startsOn: "2026-09-01", endsOn: "2027-08-31", feeKurus: 2000, paymentNote: "Çarşamba günleri standda elden.\nHavale: SKY LAB hesabı, açıklamaya adını yaz." };
const unpaid = { status: "not_member", year, reminder: true, past: ["2025–2026"] };
const registered = { ...unpaid, reminder: false, past: [] };
const paid = { status: "member", year, payment: { amountKurus: 2000, method: "cash", receivedOn: "2026-12-24" }, reminder: false, past: ["2025–2026"] };

async function installSession(context: BrowserContext, label: string) {
  const fixture = await seedAuthenticatedSession(label, { contractToken: true });
  await context.addCookies([
    { name: "__Host-sky-account", value: fixture.handle, url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" },
  ]);
  return fixture;
}

async function coreAnswers(inspector: APIRequestContext, subject: string, answer: object | null, delayMs = 0) {
  const response = await inspector.put(`${mockCoreUrl}/__e2e/membership/${encodeURIComponent(subject)}`, { data: { answer, delayMs } });
  expect(response.status()).toBe(200);
}

const strip = (page: Page) => page.locator("[aria-live]").filter({ hasText: "üyeliğin yok" });

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations).toEqual([]);
}

async function expectFits(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("a team member who has not paid is told on every page until the payment is recorded", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  if (testInfo.project.name === "mobile") await page.setViewportSize({ width: 375, height: 812 });
  const fixture = await installSession(context, `membership-${testInfo.project.name}-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    await coreAnswers(inspector, fixture.subject, unpaid);
    await page.goto("/club-profile");
    await expect(strip(page)).toHaveCount(1);
    await expect(strip(page)).toContainText("2026–2027 üyeliğin yok. Yıllık ücret 20 TL.");
    // Under the top bar, not behind it
    const bar = (await page.getByRole("banner").boundingBox())!;
    const line = (await strip(page).boundingBox())!;
    expect(line.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    // Two lines of text at most, with the button beside them
    expect(line.height).toBeLessThanOrEqual(66);
    await expectFits(page);
    await expectAccessible(page);

    const howToPay = strip(page).getByRole("button", { name: "Nasıl ödenir" });
    await howToPay.click();
    const dialog = page.getByRole("dialog", { name: "Nasıl ödenir" });
    await expect(dialog).toContainText("Çarşamba günleri standda elden.");
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(howToPay).toBeFocused();

    const row = page.getByRole("button", { name: "2026–2027 yılı", exact: true });
    await expect(row).toHaveAccessibleDescription("Üye değilsin");

    // The payment is recorded; the next page, opened without a reload, no longer asks for it
    await coreAnswers(inspector, fixture.subject, paid);
    await page.getByRole("link", { name: /^Geri:/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Kişisel bilgiler" })).toBeVisible();
    await expect(strip(page)).toHaveCount(0);

    // Back brings the page the router kept, whose row was read before the payment
    const pageReads: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname === "/club-profile" && !request.headers()["next-router-prefetch"]) pageReads.push(request.url());
    });
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Kulüp profili" })).toBeVisible();
    await expect(row).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
    await expect(strip(page)).toHaveCount(0);
    expect(pageReads).toEqual([]);

    await page.goto("/club-profile");
    await expect(row).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
    await row.click();
    const details = page.getByRole("dialog", { name: "2026–2027 yılı" });
    await expect(details).toContainText("24.12.2026");
    await expect(details).toContainText("2025–2026");
    await expectFits(page);
    await expectAccessible(page);
    await expect(strip(page)).toHaveCount(0);
  } finally {
    await inspector.dispose();
  }
});

test("a registered person in no team has the row and no strip", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one browser-backed check is sufficient");
  const fixture = await installSession(context, `membership-registered-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    await coreAnswers(inspector, fixture.subject, registered);
    const answered = page.waitForResponse((response) => response.url().endsWith("/api/account/membership"));
    await page.goto("/club-profile");
    expect(await (await answered).json()).toMatchObject({ membership: { status: "not_member", reminder: false }, known: true });
    await page.getByRole("button", { name: "2026–2027 yılı", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "2026–2027 yılı" });
    await expect(dialog.getByRole("region", { name: "Nasıl ödenir" })).toContainText("Havale: SKY LAB hesabı");
    await expect(strip(page)).toHaveCount(0);
  } finally {
    await inspector.dispose();
  }
});

test("a member whose payment is not linked yet is a member, and sees the payment after a reload", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one browser-backed check is sufficient");
  const fixture = await installSession(context, `membership-unlinked-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const row = page.getByRole("button", { name: "2026–2027 yılı", exact: true });
  const dialog = page.getByRole("dialog", { name: "2026–2027 yılı" });
  try {
    await coreAnswers(inspector, fixture.subject, { status: "member", year, reminder: false, past: ["2025–2026"] });
    const answered = page.waitForResponse((response) => response.url().endsWith("/api/account/membership"));
    await page.goto("/club-profile");
    expect(await (await answered).json()).toMatchObject({ membership: { status: "member", payment: null }, known: true });
    await expect(row).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
    await expect(strip(page)).toHaveCount(0);
    await row.click();
    await expect(dialog).toContainText("2025–2026");
    await expect(dialog).not.toContainText("Ödeme günü");
    await expect(dialog).not.toContainText("Tutar");
    await expect(dialog).not.toContainText("Nasıl ödenir");

    await coreAnswers(inspector, fixture.subject, paid);
    await page.reload();
    await row.click();
    await expect(dialog).toContainText("24.12.2026");
    await expect(strip(page)).toHaveCount(0);
  } finally {
    await inspector.dispose();
  }
});

test("inside SkyApp the strip is there once, at the top of the view", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "SkyApp opens it on a phone");
  const fixture = await installSession(context, `membership-skyapp-${testInfo.retry}`);
  await context.addCookies([{ name: "__Host-sky-account-embed", value: "skyapp", url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" }]);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    await coreAnswers(inspector, fixture.subject, unpaid);
    await page.goto("/club-profile");
    await expect(page.locator(".shell[data-embedded='skyapp']")).toBeVisible();
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(strip(page)).toHaveCount(1);
    expect((await strip(page).boundingBox())!.y).toBe(0);
    await expectFits(page);
    await expectAccessible(page);
  } finally {
    await inspector.dispose();
  }
});

test("a core that is off shows nothing, and a slow one holds no page back", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one browser-backed check is sufficient");
  const fixture = await installSession(context, `membership-off-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const row = page.getByRole("button", { name: "2026–2027 yılı", exact: true });
  try {
    await coreAnswers(inspector, fixture.subject, null);
    const answered = page.waitForResponse((response) => response.url().endsWith("/api/account/membership"));
    await page.goto("/club-profile");
    const response = await answered;
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ membership: null, known: true });
    await expect(page.getByText("SKY numarası")).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(strip(page)).toHaveCount(0);

    // Past the BFF's three seconds: the page is there long before, and the row never comes
    await coreAnswers(inspector, fixture.subject, unpaid, 20_000);
    const late = page.waitForResponse((candidate) => candidate.url().endsWith("/api/account/membership"));
    await page.goto("/club-profile", { waitUntil: "commit" });
    await expect(page.getByText("SKY numarası")).toBeVisible({ timeout: 2_500 });
    expect(await (await late).json()).toEqual({ membership: null, known: false });
    await expect(row).toHaveCount(0);
    await expect(strip(page)).toHaveCount(0);
  } finally {
    await inspector.dispose();
  }
});

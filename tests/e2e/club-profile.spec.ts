import { devices } from "@playwright/test";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { csrfTokenFor, seedAuthenticatedSession, seedSudoProof } from "./auth-session";
import { AxeBuilder, escapeFrom, expect, settled, test } from "./browser-test";

const baseUrl = "https://127.0.0.1:3100";
const mockCoreUrl = `https://127.0.0.1:${process.env.E2E_MOCK_CORE_PORT ?? "3101"}`;
const sessionCookieName = "__Host-sky-account";

/** A minimal but well-formed 1x1 PNG so both the browser and the mock core sniff it as PNG. */
const pngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><script>alert(1)</script></svg>', "utf8");

type MockCoreState = {
  profile: Record<string, unknown>;
  requests: Array<{ method: string; path: string; body?: Record<string, unknown>; fields?: string[]; byteLength?: number }>;
  /** Per request: whether it carried `X-Request-Id` and a sampled `traceparent`. */
  correlation: Array<{ requestId: boolean; traceparent: boolean }>;
  pictures: Array<{ id: string; contentType: string; byteLength: number; base64: string }>;
};

function collectPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function installSession(context: BrowserContext, label: string) {
  const fixture = await seedAuthenticatedSession(label, { contractToken: true });
  await context.addCookies([{
    name: sessionCookieName,
    value: fixture.handle,
    url: baseUrl,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    expires: Math.floor(Date.now() / 1_000) + 8 * 60 * 60,
  }]);
  return fixture;
}

async function mockCoreState(request: APIRequestContext, subject: string): Promise<MockCoreState> {
  const response = await request.get(`${mockCoreUrl}/__e2e/users/${encodeURIComponent(subject)}`);
  expect(response.status()).toBe(200);
  return response.json() as Promise<MockCoreState>;
}

async function gotoClubProfile(page: Page) {
  const refreshResponse = page.waitForResponse((response) => response.url().endsWith("/api/auth/session/refresh"));
  await page.goto("/club-profile");
  expect((await refreshResponse).status()).toBe(204);
  await expect(page.getByRole("heading", { level: 1, name: "Kulüp profili" })).toBeVisible();
}

test("club profile fields and picture round-trip through the mock core", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one browser-backed round trip is sufficient");
  test.setTimeout(90_000);
  const fixture = await installSession(context, `club-profile-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const errors = collectPageErrors(page);

  try {
    await gotoClubProfile(page);
    await expect(page.getByText("Ada Lovelace")).toBeVisible();
    await expect(page.getByText("SKY-0000042")).toBeVisible();
    await expect(page.getByRole("button", { name: "Öğrenci kartı" })).toHaveAccessibleDescription("Bağlı");
    await expect(page.getByText(/\+905551112233/)).toBeVisible();
    await expect(page.getByText(/telefonu yönetim ekibi günceller/)).toBeVisible();
    const faculty = page.getByRole("button", { name: "Fakülte", exact: true });
    const linkedin = page.getByRole("button", { name: "LinkedIn bağlantısı", exact: true });
    await expect(faculty).toHaveAccessibleDescription("Elektrik-Elektronik Fakültesi");
    await expect(page.getByRole("img", { name: "Profil fotoğrafı" })).toBeVisible();
    await expect(page.locator("input[name='firstName'], input[name='phone'], input[name='skyNumber']")).toHaveCount(0);
    const initialState = await mockCoreState(inspector, fixture.subject);
    expect(initialState.requests.map(({ method, path }) => `${method} ${path}`)).toEqual(["GET /v1/users/me"]);
    // The server-side call to core carries the request's ID and its trace (sözleşme §2.2, §2.3).
    expect(initialState.correlation).toEqual([{ requestId: true, traceparent: true }]);

    await test.step("edit and save only the changed fields", async () => {
      // Every row opens the same dialog, on its own field
      await faculty.click();
      const form = page.getByRole("form", { name: "Kulüp bilgileri" });
      await expect(form.getByLabel("Fakülte", { exact: true })).toBeFocused();
      await form.getByLabel("Fakülte", { exact: true }).fill(" Makine Fakültesi ");
      await form.getByLabel("LinkedIn bağlantısı").fill("https://www.linkedin.com/in/ada-lovelace-2026");
      const patchResponse = page.waitForResponse((response) =>
        response.url().endsWith("/api/account/club-profile") && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "Kaydet" }).click();
      expect((await patchResponse).status()).toBe(200);
      const saved = page.getByRole("status").filter({ hasText: "Kaydedildi." });
      await expect(saved).toBeVisible();
      await expect(saved).toBeFocused();
      await expect(form).toBeHidden();
      await expect(faculty).toHaveAccessibleDescription("Makine Fakültesi");

      const state = await mockCoreState(inspector, fixture.subject);
      const patch = state.requests.find(({ method }) => method === "PATCH");
      expect(patch?.body).toEqual({ faculty: "Makine Fakültesi", linkedin: "https://www.linkedin.com/in/ada-lovelace-2026" });
      expect(state.profile.faculty).toBe("Makine Fakültesi");
      expect(state.profile.university).toBe("Yıldız Teknik Üniversitesi");

      await page.reload();
      await expect(faculty).toHaveAccessibleDescription("Makine Fakültesi");
      await expect(linkedin).toHaveAccessibleDescription("https://www.linkedin.com/in/ada-lovelace-2026");
    });

    await test.step("reject a wrong type in the browser before any request", async () => {
      await page.getByLabel("Profil fotoğrafı dosyası").setInputFiles({ name: "vector.svg", mimeType: "image/svg+xml", buffer: svgBytes });
      await expect(page.getByRole("alert").filter({ hasText: "PNG, JPEG ya da WebP seç." })).toBeVisible();
      await expect(page.getByRole("button", { name: "Fotoğrafı yükle" })).toHaveCount(0);
      const state = await mockCoreState(inspector, fixture.subject);
      expect(state.requests.filter(({ method }) => method === "POST")).toHaveLength(0);
    });

    await test.step("preview, upload and replace the picture", async () => {
      await page.getByLabel("Profil fotoğrafı dosyası").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: pngBytes });
      const preview = page.getByRole("img", { name: "Yeni fotoğraf önizlemesi" });
      await expect(preview).toBeVisible();
      await expect(preview).toHaveAttribute("src", /^blob:/);
      await expect(page.getByRole("dialog", { name: "Yeni fotoğraf" })).toBeVisible();
      const state = await mockCoreState(inspector, fixture.subject);
      expect(state.requests.filter(({ method }) => method === "POST")).toHaveLength(0);

      const uploadResponse = page.waitForResponse((response) =>
        response.url().endsWith("/api/account/club-profile/picture") && response.request().method() === "POST");
      await page.getByRole("button", { name: "Fotoğrafı yükle" }).click();
      expect((await uploadResponse).status()).toBe(200);
      await expect(page.getByRole("status").filter({ hasText: "Fotoğraf güncellendi." })).toBeVisible();
      const current = page.getByRole("img", { name: "Profil fotoğrafı" });
      await expect(current).toBeVisible();

      const uploaded = await mockCoreState(inspector, fixture.subject);
      expect(uploaded.pictures).toHaveLength(1);
      expect(uploaded.pictures[0]).toMatchObject({ contentType: "image/png", byteLength: pngBytes.length, base64: pngBytes.toString("base64") });
      const post = uploaded.requests.find(({ method }) => method === "POST");
      expect(post).toMatchObject({ fields: ["file"], byteLength: pngBytes.length });
      expect(uploaded.profile.profilePictureUrl).toContain(`picture=${uploaded.pictures[0]!.id}`);
      await expect(current).toHaveAttribute("src", new RegExp(`picture=${uploaded.pictures[0]!.id}`));
    });

    await test.step("remove the picture after confirmation", async () => {
      const trigger = page.getByRole("button", { name: "Fotoğrafı kaldır" });
      await trigger.click();
      const dialog = page.getByRole("alertdialog", { name: "Fotoğraf kaldırılsın mı?" });
      await expect(dialog).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(0);
      await escapeFrom(dialog);
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      expect((await mockCoreState(inspector, fixture.subject)).requests.filter(({ method }) => method === "DELETE")).toHaveLength(0);

      await trigger.click();
      const deleteResponse = page.waitForResponse((response) =>
        response.url().endsWith("/api/account/club-profile/picture") && response.request().method() === "DELETE");
      await dialog.getByRole("button", { name: "Fotoğrafı kaldır" }).click();
      expect((await deleteResponse).status()).toBe(200);
      await expect(page.getByRole("status").filter({ hasText: "Fotoğraf kaldırıldı." })).toBeVisible();
      await expect(page.getByRole("button", { name: "Fotoğraf seç" })).toBeVisible();
      await expect(page.getByRole("img", { name: "Profil fotoğrafı" })).toHaveCount(0);
      const removed = await mockCoreState(inspector, fixture.subject);
      expect(removed.profile.profilePictureUrl).toBeNull();
      expect(removed.requests.filter(({ method }) => method === "DELETE")).toHaveLength(1);
    });

    await test.step("remove the card after confirmation", async () => {
      await page.getByRole("button", { name: "Öğrenci kartı" }).click();
      await page.getByRole("dialog", { name: "Öğrenci kartı" }).getByRole("button", { name: "Kartı kaldır" }).click();
      const dialog = page.getByRole("alertdialog", { name: "Kart kaldırılsın mı?" });
      await expect(dialog).toBeVisible();
      const deleteResponse = page.waitForResponse((response) =>
        response.url().endsWith("/api/account/club-profile/student-card") && response.request().method() === "DELETE");
      await dialog.getByRole("button", { name: "Kartı kaldır" }).click();
      expect((await deleteResponse).status()).toBe(200);
      await expect(page.getByRole("status").filter({ hasText: "Kart kaldırıldı." })).toBeFocused();
      await expect(page.getByText(/^Bağlı değil\./)).toBeVisible();
      await expect(page.getByRole("button", { name: "Öğrenci kartı" })).toHaveCount(0);
      const removed = await mockCoreState(inspector, fixture.subject);
      expect(removed.profile.studentCardLinked).toBe(false);
      expect(removed.requests.some(({ method, path }) => method === "DELETE" && path === "/v1/skypass/card-bind")).toBe(true);

      await page.reload();
      await expect(page.getByText(/^Bağlı değil\./)).toBeVisible();
    });

    expect(errors).toEqual([]);
  } finally {
    await inspector.dispose();
  }
});

test("a YTÜ-linked person sees university, faculty and department from the YTÜ account", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one browser-backed pass is sufficient");
  test.setTimeout(90_000);
  const fixture = await installSession(context, `club-profile-ytu-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const api = await playwright.request.newContext({
    baseURL: baseUrl,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { cookie: `${sessionCookieName}=${fixture.handle}` },
  });
  const errors = collectPageErrors(page);

  try {
    const seeded = await inspector.put(`${mockCoreUrl}/__e2e/users/${encodeURIComponent(fixture.subject)}`, {
      data: { ytuLinked: true, faculty: "Bilgisayar ve Bilişim Bilimleri Fakültesi", department: "Bilgisayar Mühendisliği" },
    });
    expect(seeded.status()).toBe(200);

    await test.step("the BFF refuses a YTÜ field change before core sees it", async () => {
      const read = await api.get("/api/account/club-profile");
      expect(read.status()).toBe(200);
      const { csrfToken, profile } = await read.json() as { csrfToken: string; profile: Record<string, unknown> };
      expect(profile.ytuLinked).toBe(true);
      const refused = await api.patch("/api/account/club-profile", {
        headers: { origin: baseUrl, "sec-fetch-site": "same-origin", "x-csrf-token": csrfToken, "content-type": "application/json" },
        data: JSON.stringify({ department: "Fizik" }),
      });
      expect(refused.status()).toBe(409);
      expect(await refused.json()).toMatchObject({ status: 409, field: "department", title: "Bu bilgi YTÜ hesabından gelir" });
      const state = await mockCoreState(inspector, fixture.subject);
      expect(state.requests.filter(({ method }) => method === "PATCH")).toHaveLength(0);
      expect(state.profile.department).toBe("Bilgisayar Mühendisliği");
    });

    await test.step("the page shows the three fields read-only and saves LinkedIn alone", async () => {
      await gotoClubProfile(page);
      const fromYtu = page.getByRole("region", { name: "Kulüp bilgileri" });
      await expect(fromYtu).toContainText("Yıldız Teknik Üniversitesi");
      await expect(fromYtu).toContainText("Bilgisayar ve Bilişim Bilimleri Fakültesi");
      await expect(fromYtu).toContainText("Bilgisayar Mühendisliği");
      await expect(fromYtu).toContainText("Üniversite, fakülte ve bölüm YTÜ hesabından gelir.");
      // LinkedIn is the only row to press
      await expect(fromYtu.getByRole("button")).toHaveCount(1);
      await expect(page.locator("input[name='university'], input[name='faculty'], input[name='department']")).toHaveCount(0);

      const accessibility = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);

      await page.getByRole("button", { name: "LinkedIn bağlantısı", exact: true }).click();
      await expect(page.locator("input[name='university'], input[name='faculty'], input[name='department']")).toHaveCount(0);
      await page.getByRole("textbox", { name: "LinkedIn bağlantısı" }).fill("https://www.linkedin.com/in/ada-ytu");
      const patchResponse = page.waitForResponse((response) =>
        response.url().endsWith("/api/account/club-profile") && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "Kaydet" }).click();
      expect((await patchResponse).status()).toBe(200);
      await expect(page.getByRole("status").filter({ hasText: "Kaydedildi." })).toBeVisible();
      const state = await mockCoreState(inspector, fixture.subject);
      expect(state.requests.find(({ method }) => method === "PATCH")?.body).toEqual({ linkedin: "https://www.linkedin.com/in/ada-ytu" });
    });

    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
    await inspector.dispose();
  }
});

test("the editable club profile passes axe and fits a 320px WebView", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one accessibility pass of the ready state is sufficient");
  const { defaultBrowserType: _browserType, ...pixel } = devices["Pixel 7"];
  void _browserType;
  for (const viewport of [{ width: 1280, height: 900 }, { width: 320, height: 720 }]) {
    const context = await browser.newContext({
      ...(viewport.width === 320 ? pixel : {}),
      viewport,
      baseURL: baseUrl,
      ignoreHTTPSErrors: true,
    });
    try {
      await installSession(context, `club-profile-axe-${viewport.width}-${testInfo.retry}`);
      const page = settled(await context.newPage());
      const errors = collectPageErrors(page);
      await gotoClubProfile(page);
      await expect(page.getByRole("button", { name: "Fakülte", exact: true })).toBeVisible();
      const analyze = async (state: string) => {
        const accessibility = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(accessibility.violations, `${state}: ${JSON.stringify(accessibility.violations, null, 2)}`).toEqual([]);
      };
      await analyze("rows");

      await page.getByRole("button", { name: "Fakülte", exact: true }).click();
      const form = page.getByRole("form", { name: "Kulüp bilgileri" });
      await expect(form).toBeVisible();
      await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
      await analyze("form dialog");
      await form.getByRole("button", { name: "Vazgeç" }).click();
      await expect(form).toBeHidden();

      await page.getByLabel("Profil fotoğrafı dosyası").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: pngBytes });
      await expect(page.getByRole("button", { name: "Fotoğrafı yükle" })).toBeVisible();
      await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));

      const overflow = await page.evaluate(() => ({
        body: document.body.scrollWidth - document.body.clientWidth,
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      expect(overflow.body, "body must not overflow horizontally").toBeLessThanOrEqual(1);
      expect(overflow.document, "document must not overflow horizontally").toBeLessThanOrEqual(1);

      await analyze("photo dialog");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

test("the BFF re-validates picture bytes and origin before anything reaches core", async ({ context, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one server-side assertion is sufficient");
  const fixture = await installSession(context, `club-profile-api-${testInfo.retry}`);
  const cookie = `${sessionCookieName}=${fixture.handle}`;
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const api = await playwright.request.newContext({
    baseURL: baseUrl,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { cookie },
  });

  try {
    const read = await api.get("/api/account/club-profile");
    expect(read.status()).toBe(200);
    const { csrfToken, profile } = await read.json() as { csrfToken: string; profile: Record<string, unknown> };
    expect(profile.skyNumber).toBe("SKY-0000042");
    expect(JSON.stringify(profile)).not.toContain(fixture.subject);

    const mutationHeaders = { origin: baseUrl, "sec-fetch-site": "same-origin", "x-csrf-token": csrfToken };
    const disguised = await api.post("/api/account/club-profile/picture", {
      headers: mutationHeaders,
      multipart: { file: { name: "me.png", mimeType: "image/png", buffer: svgBytes } },
    });
    expect(disguised.status()).toBe(415);
    expect(disguised.headers()["cache-control"]).toBe("no-store");
    expect(await disguised.json()).toMatchObject({ title: "Dosya türü desteklenmiyor" });

    const foreignOrigin = await api.post("/api/account/club-profile/picture", {
      headers: { ...mutationHeaders, origin: "https://attacker.invalid" },
      multipart: { file: { name: "me.png", mimeType: "image/png", buffer: pngBytes } },
    });
    expect(foreignOrigin.status()).toBe(403);

    const forgedProof = await api.patch("/api/account/club-profile", {
      headers: { ...mutationHeaders, "x-csrf-token": "forged", "content-type": "application/json" },
      data: JSON.stringify({ faculty: "Sahte Fakülte" }),
    });
    expect(forgedProof.status()).toBe(403);

    const namesLocked = await api.patch("/api/account/club-profile", {
      headers: { ...mutationHeaders, "content-type": "application/json" },
      data: JSON.stringify({ firstName: "Mallory" }),
    });
    expect(namesLocked.status()).toBe(400);

    const state = await mockCoreState(inspector, fixture.subject);
    expect(state.requests.map(({ method }) => method)).toEqual(["GET"]);
    expect(state.profile.firstName).toBe("Ada");
    expect(state.pictures).toHaveLength(0);
  } finally {
    await api.dispose();
    await inspector.dispose();
  }
});

/** Google's artwork actually loaded and is drawn at least 48 px tall (brand guidelines). */
async function expectWalletArtwork(page: Page, file: string) {
  const image = page.getByRole("button", { name: "Google Cüzdana ekle" }).getByRole("img");
  // `<picture>` picks its source again after a viewport change, so wait for the loaded one.
  await expect.poll(() => image.evaluate((element: HTMLImageElement) =>
    element.complete && element.naturalWidth > 0 ? new URL(element.currentSrc).pathname : null)).toBe(`/google-wallet/${file}`);
  expect((await image.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
}

type MockWalletState = {
  available: boolean;
  issued: boolean;
  requests: Array<{ method: string; path: string }>;
  saveUrls: string[];
};


test("SkyPass goes to Google Wallet in a new tab and comes off it again", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one browser-backed round trip is sufficient");
  test.setTimeout(90_000);
  const fixture = await installSession(context, `club-profile-wallet-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const walletUrl = `${mockCoreUrl}/__e2e/wallet/${encodeURIComponent(fixture.subject)}`;
  const walletState = async () => (await inspector.get(walletUrl)).json() as Promise<MockWalletState>;
  const errors = collectPageErrors(page);
  await context.route("https://pay.google.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Google Wallet</title><p>stub</p>" }));

  try {
    await test.step("the section stays hidden while core has Google Wallet off", async () => {
      await gotoClubProfile(page);
      await expect(page.getByRole("region", { name: "Google Cüzdan" })).toHaveCount(0);
      expect((await walletState()).requests.map(({ method, path }) => `${method} ${path}`)).toEqual(["GET /v1/skypass/wallet"]);
    });

    expect((await inspector.put(walletUrl, { data: { available: true } })).status()).toBe(200);
    const csrfToken = csrfTokenFor(fixture.sessionId);
    const methods = (active: { method: "reauth"; expiresAt: string } | null) =>
      page.route("**/api/account/sudo/methods", (route) =>
        route.fulfill({ json: { methods: ["password"], fallback: null, active, csrfToken } }));

    await test.step("without Sudo mode the button opens the Sudo dialog and nothing else", async () => {
      await methods(null);
      await gotoClubProfile(page);
      const section = page.getByRole("region", { name: "Google Cüzdan" });
      await expect(section.getByText("SkyPass", { exact: true })).toBeVisible();
      await expect(section.getByText("Pas etkin.")).toHaveCount(0);
      await expectWalletArtwork(page, "tr_add_to_google_wallet_button.svg");
      const accessibility = await new AxeBuilder({ page })
        .include("section[aria-labelledby]")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);

      const popups: unknown[] = [];
      page.on("popup", (popup) => popups.push(popup));
      await section.getByRole("button", { name: "Google Cüzdana ekle" }).click();
      const dialog = page.getByRole("dialog", { name: "Kimliğini doğrula" });
      await expect(dialog).toBeVisible();
      await escapeFrom(dialog);
      await expect(dialog).toHaveCount(0);
      expect(popups).toHaveLength(0);

      // The server's own 428 for this route is asserted without `page.route` in `sudo-gate.spec.ts`.
      expect((await walletState()).saveUrls).toHaveLength(0);
    });

    await test.step("the save link opens in a new tab without an opener and leaves no trace here", async () => {
      const { expiresAt } = await seedSudoProof(fixture.sessionId);
      await page.unroute("**/api/account/sudo/methods");
      await methods({ method: "reauth", expiresAt: expiresAt.toISOString() });
      const section = page.getByRole("region", { name: "Google Cüzdan" });
      await section.getByRole("button", { name: "Google Cüzdana ekle" }).click();
      await expect(section.getByRole("status")).toContainText("Kimliğin doğrulandı");

      const popupPromise = page.waitForEvent("popup");
      await section.getByRole("button", { name: "Google Cüzdana ekle" }).click();
      const popup = await popupPromise;
      await popup.waitForURL(/^https:\/\/pay\.google\.com\/gp\/v\/save\//);
      const { saveUrls } = await walletState();
      expect(saveUrls).toHaveLength(1);
      expect(popup.url()).toBe(saveUrls[0]);
      expect(await popup.evaluate(() => window.opener)).toBeNull();
      await popup.close();

      await expect(section.getByRole("status")).toContainText("Google Cüzdan yeni sekmede açıldı");
      await expect(section.getByText("Pas etkin.")).toBeVisible();
      expect(page.url()).toBe(`${baseUrl}/club-profile`);
      const traces = await page.evaluate(() => [
        document.documentElement.outerHTML,
        JSON.stringify({ ...window.localStorage }),
        JSON.stringify({ ...window.sessionStorage }),
      ].join("\n"));
      expect(traces).not.toContain("gp/v/save");
      await testInfo.attach("skypass-wallet-issued", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });

    await test.step("the section fits a 320px WebView", async () => {
      await page.setViewportSize({ width: 320, height: 720 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "document must not overflow horizontally").toBeLessThanOrEqual(1);
      await expectWalletArtwork(page, "tr_add_to_google_wallet_badge.svg");
      await testInfo.attach("skypass-wallet-320", {
        body: await page.getByRole("region", { name: "Google Cüzdan" }).screenshot(),
        contentType: "image/png",
      });
      await page.setViewportSize({ width: 1280, height: 900 });
    });

    await test.step("a rate-limited link explains the wait and opens nothing", async () => {
      expect((await inspector.put(walletUrl, { data: { failNext: 429 } })).status()).toBe(200);
      const section = page.getByRole("region", { name: "Google Cüzdan" });
      const popupPromise = page.waitForEvent("popup");
      await section.getByRole("button", { name: "Google Cüzdana ekle" }).click();
      const popup = await popupPromise;
      await expect(section.getByRole("alert")).toContainText("42 saniye sonra yeniden dene");
      await expect.poll(() => popup.isClosed()).toBe(true);
      expect((await walletState()).saveUrls).toHaveLength(1);
    });

    await test.step("revoking asks first and ends the pass", async () => {
      const section = page.getByRole("region", { name: "Google Cüzdan" });
      await section.getByRole("button", { name: "Cüzdandan kaldır" }).click();
      const dialog = page.getByRole("alertdialog", { name: "Pas Google Cüzdan’dan kaldırılsın mı?" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Pası kaldır" }).click();
      await expect(section.getByRole("status")).toContainText("Pas kaldırıldı");
      await expect(section.getByText("SkyPass", { exact: true })).toBeVisible();
      await expect(section.getByText("Pas etkin.")).toHaveCount(0);
      const state = await walletState();
      expect(state.issued).toBe(false);
      expect(state.requests.filter(({ method }) => method === "DELETE")).toHaveLength(1);
      await testInfo.attach("skypass-wallet-revoked", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });

    // The browser reports the deliberate 429 above as a failed resource load; nothing else may fail.
    expect(errors.filter((message) => !/status of 429/.test(message))).toEqual([]);
  } finally {
    await inspector.dispose();
  }
});

test("an iPhone gets a note instead of the Google Wallet button", async ({ browser, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one pass is sufficient");
  const { defaultBrowserType: _browserType, ...iphone } = devices["iPhone 15"];
  void _browserType;
  const context = await browser.newContext({ ...iphone, baseURL: baseUrl, ignoreHTTPSErrors: true });
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    const fixture = await installSession(context, `club-profile-wallet-ios-${testInfo.retry}`);
    const walletUrl = `${mockCoreUrl}/__e2e/wallet/${encodeURIComponent(fixture.subject)}`;
    expect((await inspector.put(walletUrl, { data: { available: true, issued: true } })).status()).toBe(200);
    const page = settled(await context.newPage());
    const errors = collectPageErrors(page);
    await gotoClubProfile(page);
    const section = page.getByRole("region", { name: "Google Cüzdan" });
    await expect(section).toContainText("Google Cüzdan iPhone’da yok.");
    await expect(section.getByRole("button", { name: "Google Cüzdana ekle" })).toHaveCount(0);
    await expect(section.getByRole("button", { name: "Cüzdandan kaldır" })).toBeVisible();
    // Core answers no `apple` yet: nothing about it on the page.
    await expect(page.getByRole("region", { name: "Apple Cüzdan" })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await inspector.dispose();
    await context.close();
  }
});

test("an iPhone gets SkyPass in Apple Wallet and ends it", async ({ browser, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one pass is sufficient");
  const { defaultBrowserType: _browserType, ...iphone } = devices["iPhone 15"];
  void _browserType;
  const context = await browser.newContext({ ...iphone, baseURL: baseUrl, ignoreHTTPSErrors: true });
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    const fixture = await installSession(context, `club-profile-apple-wallet-${testInfo.retry}`);
    const walletUrl = `${mockCoreUrl}/__e2e/wallet/${encodeURIComponent(fixture.subject)}`;
    expect((await inspector.put(walletUrl, {
      data: { available: true, apple: { available: true, issued: false } },
    })).status()).toBe(200);
    const { expiresAt } = await seedSudoProof(fixture.sessionId);
    const page = settled(await context.newPage());
    await page.route("**/api/account/sudo/methods", (route) => route.fulfill({
      json: {
        methods: ["password"],
        fallback: null,
        active: { method: "reauth", expiresAt: expiresAt.toISOString() },
        csrfToken: csrfTokenFor(fixture.sessionId),
      },
    }));
    await gotoClubProfile(page);
    const section = page.getByRole("region", { name: "Apple Cüzdan" });
    const add = section.getByRole("button", { name: "Apple Cüzdan’a ekle" });
    await expect(add).toBeVisible();
    await expect(section.getByText("SkyPass", { exact: true })).toBeVisible();
    // Nothing to do with Google Wallet here, so its note stays away.
    await expect(page.getByRole("region", { name: "Google Cüzdan" })).toHaveCount(0);
    const accessibility = await new AxeBuilder({ page })
      .include('section[aria-label="Apple Cüzdan"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);

    // Safari opens Wallet for this type; Chromium, which has none, downloads it.
    const download = page.waitForEvent("download");
    await add.click();
    expect((await download).url()).toMatch(/^blob:/);
    await expect(section.getByRole("status")).toContainText("Kart hazır.");
    await expect(section.getByText("Kart etkin.")).toBeVisible();
    expect(page.url()).toBe(`${baseUrl}/club-profile`);

    await section.getByRole("button", { name: "Kartı iptal et" }).click();
    await page.getByRole("alertdialog", { name: "Apple Cüzdan kartı iptal edilsin mi?" })
      .getByRole("button", { name: "Kartı iptal et" }).click();
    await expect(section.getByRole("status")).toContainText("Kart iptal edildi.");
    await expect(section.getByText("Kart etkin.")).toHaveCount(0);
  } finally {
    await inspector.dispose();
    await context.close();
  }
});

test("a Mac gets both wallets in one SkyPass box", async ({ browser, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "account-ui-matrix", "one pass is sufficient");
  const { defaultBrowserType: _browserType, ...desktop } = devices["Desktop Safari"];
  void _browserType;
  const context = await browser.newContext({ ...desktop, baseURL: baseUrl, ignoreHTTPSErrors: true });
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    const fixture = await installSession(context, `club-profile-mac-wallets-${testInfo.retry}`);
    const walletUrl = `${mockCoreUrl}/__e2e/wallet/${encodeURIComponent(fixture.subject)}`;
    expect((await inspector.put(walletUrl, {
      data: { available: true, apple: { available: true, issued: true } },
    })).status()).toBe(200);
    const page = settled(await context.newPage());
    await gotoClubProfile(page);
    const google = page.getByRole("region", { name: "Google Cüzdan" });
    const apple = page.getByRole("region", { name: "Apple Cüzdan" });
    const addGoogle = google.getByRole("button", { name: "Google Cüzdana ekle" });
    const addApple = apple.getByRole("button", { name: "Apple Cüzdan’a ekle" });
    await expect(addGoogle).toBeVisible();
    await expect(addApple).toBeVisible();
    await expect(page.getByText("SkyPass", { exact: true })).toHaveCount(1);
    await expect(apple).toContainText("Apple Cüzdan kartı etkin.");
    await expect(google).not.toContainText("etkin");
    const accessibility = await new AxeBuilder({ page })
      .include('section[aria-label="Google Cüzdan"]')
      .include('section[aria-label="Apple Cüzdan"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(accessibility.violations, JSON.stringify(accessibility.violations, null, 2)).toEqual([]);

    // Side by side on a wide window, one under the other on a narrow one.
    const left = async (button: typeof addGoogle) => Math.round((await button.boundingBox())?.x ?? -1);
    expect(await left(addApple)).toBeGreaterThan(await left(addGoogle));
    // 820 px: the side menu leaves less than two of Google's buttons.
    for (const width of [820, 420]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => await left(addApple) - await left(addGoogle)).toBe(0);
      const googleBox = await addGoogle.boundingBox();
      const appleBox = await addApple.boundingBox();
      expect(appleBox?.y).toBeGreaterThan((googleBox?.y ?? 0) + (googleBox?.height ?? 0));
    }
  } finally {
    await inspector.dispose();
    await context.close();
  }
});

const teamPageSwitch = "Ekip sayfalarında görün";

type ConsentState = {
  items: Array<{ purpose: string; status: string }>;
  requests: Array<{ method: string; body?: unknown; purpose?: string }>;
};

async function consentState(request: APIRequestContext, subject: string): Promise<ConsentState> {
  const response = await request.get(`${mockCoreUrl}/__e2e/consents/${encodeURIComponent(subject)}`);
  expect(response.status()).toBe(200);
  return response.json() as Promise<ConsentState>;
}

test("the team page switch is on, records the objection off and ends it on through core", async ({ context, page, playwright }, testInfo) => {
  const fixture = await installSession(context, `team-page-${testInfo.project.name}-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    await gotoClubProfile(page);
    const toggle = page.getByRole("switch", { name: teamPageSwitch, exact: true });
    await expect(toggle).toBeChecked();

    const objected = page.waitForResponse((candidate) =>
      candidate.url().endsWith("/api/account/team-page-consent") && candidate.request().method() === "DELETE");
    await toggle.click();
    expect((await objected).status()).toBe(200);
    await expect(toggle).not.toBeChecked();
    let state = await consentState(inspector, fixture.subject);
    expect(state.requests.at(-1)).toEqual({
      method: "POST",
      body: { purpose: "team_page_objection", textVersion: "ekip-sayfasi-itiraz-v1", source: "self" },
    });

    await page.reload();
    const reloaded = page.getByRole("switch", { name: teamPageSwitch, exact: true });
    await expect(reloaded).not.toBeChecked();
    const lifted = page.waitForResponse((candidate) =>
      candidate.url().endsWith("/api/account/team-page-consent") && candidate.request().method() === "POST");
    await reloaded.click();
    expect((await lifted).status()).toBe(200);
    await expect(reloaded).toBeChecked();
    state = await consentState(inspector, fixture.subject);
    expect(state.requests.at(-1)).toEqual({ method: "DELETE", purpose: "team_page_objection" });
  } finally {
    await inspector.dispose();
  }
});

test("the team page switch is left out while core records no consents", async ({ context, page, playwright }, testInfo) => {
  const fixture = await installSession(context, `team-page-off-${testInfo.project.name}-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    const off = await inspector.put(`${mockCoreUrl}/__e2e/consents/${encodeURIComponent(fixture.subject)}`, { data: { off: true } });
    expect(off.status()).toBe(200);
    await gotoClubProfile(page);
    await expect(page.getByRole("switch", { name: teamPageSwitch, exact: true })).toHaveCount(0);
  } finally {
    await inspector.dispose();
  }
});

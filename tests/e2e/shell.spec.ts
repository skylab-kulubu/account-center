import { randomBytes } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import {
  seedAuthenticatedSession,
  sessionExists,
  sessionState,
  setSubjectGateMarker,
} from "./auth-session";
import { escapeFrom, expect, test } from "./browser-test";

const baseUrl = "https://127.0.0.1:3100";
const sessionCookieName = "__Host-sky-account";

function failOnPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/**
 * Posts an injected form the way a native WebView would and waits for the
 * resulting address. The dev server can still reload the freshly compiled
 * page once, which discards a navigation started from the old document, so
 * the submit is repeated on the new one (every mocked answer is idempotent).
 */
async function submitInjectedForm(page: Page, action: string, expectedUrl: string | RegExp) {
  await expect(async () => {
    await page.evaluate((target) => {
      const form = document.createElement("form");
      form.method = "post";
      form.action = target;
      document.body.append(form);
      form.submit();
    }, action);
    await expect(page).toHaveURL(expectedUrl, { timeout: 5_000 });
  }).toPass({ timeout: 20_000 });
}

async function gotoAuthenticatedPage(page: Page, url: string) {
  const refreshResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith("/api/auth/session/refresh"),
  );
  await page.goto(url);
  const refreshResponse = await refreshResponsePromise;
  expect(refreshResponse.status()).toBe(204);
  // The dev server may still compile and reload the route on first use; settle before scripting the page.
  await page.waitForLoadState("networkidle");
}

function monitorTokenCanaries(page: Page, canaries: string[]) {
  const responseBodies: Array<Promise<string>> = [];
  const coveredResourceTypes = new Set<string>();
  page.on("response", (response) => {
    if (new URL(response.url()).origin !== baseUrl) return;
    const resourceType = response.request().resourceType();
    if (!["document", "fetch", "xhr", "script"].includes(resourceType)) return;
    coveredResourceTypes.add(resourceType === "xhr" ? "fetch" : resourceType);
    responseBodies.push(response.body().then((body) => body.toString("utf8")).catch(() => ""));
  });

  return async () => {
    let browserSnapshot: {
      html: string;
      local: Array<[string, string]>;
      session: Array<[string, string]>;
      pathname: string;
      heading: string | null;
    } | undefined;
    await expect(async () => {
      const candidate = await page.evaluate(() => ({
        html: document.documentElement.outerHTML,
        local: Object.entries(localStorage),
        session: Object.entries(sessionStorage),
        pathname: window.location.pathname,
        heading: document.querySelector("h1")?.textContent?.trim() ?? null,
      }));
      expect(candidate.pathname).toBe("/security");
      expect(candidate.heading).toBe("Parola ve güvenlik");
      browserSnapshot = candidate;
    }).toPass({ timeout: 10_000 });
    expect(browserSnapshot).toBeDefined();
    const exposed = [
      browserSnapshot!.html,
      ...(await Promise.all(responseBodies)),
      JSON.stringify({
        local: browserSnapshot!.local,
        session: browserSnapshot!.session,
      }),
    ].join("\n");
    for (const canary of canaries) expect(exposed).not.toContain(canary);
    expect([...coveredResourceTypes]).toEqual(
      expect.arrayContaining(["document", "fetch", "script"]),
    );
  };
}

/**
 * The security page reads `/api/account/security`, which needs a real user
 * token; the seeded session carries canaries, so the inventory is answered
 * here in the shape `src/server/security/routes.ts` produces.
 */
async function mockSecurityInventory(page: Page) {
  await page.route("**/api/account/security", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      json: {
        password: true,
        totp: [],
        passkeys: [],
        sudo: { methods: ["password"], fallback: null, active: null },
        csrfToken: "session-bound-csrf",
      },
    });
  });
}

async function installAuthenticatedSession(
  context: BrowserContext,
  project: string,
  options: { includeRefreshToken?: boolean } = {},
) {
  const fixture = await seedAuthenticatedSession(project, options);

  await context.addCookies([
    {
      name: sessionCookieName,
      value: fixture.handle,
      url: baseUrl,
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      expires: Math.floor(Date.now() / 1_000) + 8 * 60 * 60,
    },
  ]);

  const cookie = (await context.cookies(baseUrl)).find(
    (candidate) => candidate.name === sessionCookieName,
  );
  expect(cookie).toMatchObject({
    value: fixture.handle,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  });
  return fixture;
}

/**
 * The proxy's one automatic `/login` hop (`src/lib/login-redirect.ts`) sets
 * this; while it lives `/login` renders its page instead of hopping again.
 */
const loginHopCookieName = "__Host-sky-account-login-hop";

async function armLoginHopGuard(context: BrowserContext) {
  await context.addCookies([{
    name: loginHopCookieName,
    value: "1",
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  }]);
}

test("a protected page without a session goes through /login straight to the login route, once", async ({ playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one assembled-server assertion is sufficient");
  // The login route itself would talk to the production realm; the hops before it are what this asserts.
  const request = await playwright.request.newContext({ baseURL: baseUrl, ignoreHTTPSErrors: true });

  try {
    const protectedPage = await request.get("/sessions", { maxRedirects: 0 });
    expect(protectedPage.status()).toBe(307);
    expect(protectedPage.headers().location).toMatch(/\/login\?returnTo=%2Fsessions$/);

    const loginPage = await request.get("/login?returnTo=%2Fsessions", { maxRedirects: 0 });
    expect(loginPage.status()).toBe(307);
    expect(loginPage.headers().location).toMatch(/\/api\/auth\/login\?returnTo=%2Fsessions$/);
    expect(loginPage.headers()["set-cookie"]).toContain(`${loginHopCookieName}=1`);

    // Back on /login within the guard's lifetime (a loop would be): the page, not another hop.
    const again = await request.get("/login?returnTo=%2Fsessions", { maxRedirects: 0 });
    expect(again.status()).toBe(200);
    expect(again.headers().location).toBeUndefined();
    expect(await again.text()).toContain("SKY LAB ile giriş yap");

    // A fresh browser: no guard cookie.
    const fresh = await playwright.request.newContext({ baseURL: baseUrl, ignoreHTTPSErrors: true });
    try {
      const hostile = await fresh.get(`/login?returnTo=${encodeURIComponent("https://attacker.invalid/")}`, {
        maxRedirects: 0,
      });
      expect(hostile.status()).toBe(307);
      expect(hostile.headers().location).toMatch(/\/api\/auth\/login\?returnTo=%2F$/);
    } finally {
      await fresh.dispose();
    }

    // The notices are what the page is for: they render without any guard.
    for (const notice of ["/login?loggedOut=1", "/login?sessionEnded=1", "/login?error=unavailable"]) {
      const unguarded = await playwright.request.newContext({ baseURL: baseUrl, ignoreHTTPSErrors: true });
      try {
        const response = await unguarded.get(notice, { maxRedirects: 0 });
        expect(response.status(), notice).toBe(200);
        expect(response.headers().location, notice).toBeUndefined();
      } finally {
        await unguarded.dispose();
      }
    }
  } finally {
    await request.dispose();
  }
});

test("the Turkish addresses in mails already sent reach their page, signed in or through the sign-in", async ({ playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one assembled-server assertion is sufficient");
  const fixture = await seedAuthenticatedSession(`old-addresses-${testInfo.retry}`);
  const signedOut = await playwright.request.newContext({ baseURL: baseUrl, ignoreHTTPSErrors: true });
  const signedIn = await playwright.request.newContext({
    baseURL: baseUrl,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { cookie: `${sessionCookieName}=${fixture.handle}` },
  });

  try {
    for (const [oldPath, page] of [["/izinler", "/permissions"], ["/guvenlik", "/security"]] as const) {
      for (const request of [signedOut, signedIn]) {
        const moved = await request.get(oldPath, { maxRedirects: 0 });
        expect(moved.status(), oldPath).toBe(308);
        expect(new URL(moved.headers().location ?? "", baseUrl).href, oldPath).toBe(`${baseUrl}${page}`);
      }

      expect((await signedIn.get(page, { maxRedirects: 0 })).status(), page).toBe(200);

      // Signed out, the sign-in returns to the page; a target in the link's query goes nowhere.
      const hostile = await signedOut.get(`${oldPath}?returnTo=${encodeURIComponent("https://attacker.invalid/")}`, {
        maxRedirects: 0,
      });
      const target = new URL(hostile.headers().location ?? "", baseUrl);
      expect(target.origin + target.pathname, oldPath).toBe(`${baseUrl}${page}`);
      const login = await signedOut.get(target.href, { maxRedirects: 0 });
      expect(login.status(), page).toBe(307);
      expect(new URL(login.headers().location ?? "", baseUrl).href, page)
        .toBe(`${baseUrl}/login?returnTo=${encodeURIComponent(page)}`);
    }
  } finally {
    await signedOut.dispose();
    await signedIn.dispose();
  }
});

test("desktop protected pages require OIDC login without a session", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const errors = failOnPageErrors(page);
  // With the guard armed the page renders, so its markup can be asserted without leaving for Keycloak.
  await armLoginHopGuard(context);
  await page.goto("/");

  await expect(page).toHaveURL(/\/login\?returnTo=%2F$/);
  await expect(page.getByRole("heading", { name: "Hesap Merkezi’ne giriş yap" })).toBeVisible();
  await expect(page.getByRole("link", { name: "SKY LAB ile giriş yap" })).toHaveAttribute(
    "href",
    "/api/auth/login?returnTo=%2F",
  );
  expect(errors).toEqual([]);
});

test("account deletion remains visibly inert while the production rollout flag is off", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `delete-off-${testInfo.retry}`);

  await gotoAuthenticatedPage(page, "/delete-account");

  await expect(page.getByRole("heading", { name: "Hesabı sil" })).toBeVisible();
  await expect(page.getByText("Hesap silme henüz açık değil")).toBeVisible();
  await expect(page.getByRole("button", { name: "Devam et" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hesabı sil" })).toHaveCount(0);
});

test("public deletion status works without a session and never renders its receipt", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const receipt = `adr_${"r".repeat(43)}`;
  await context.addCookies([{
    name: "__Host-sky-account-delete-receipt",
    value: receipt,
    url: baseUrl,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  }]);
  await page.route("**/api/account/deletion/status", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      status: "processing",
      partial: true,
      requestedAt: "2026-09-20T12:00:01.000Z",
      updatedAt: "2026-09-20T12:00:02.000Z",
      completedAt: null,
      awaitingManualStep: false,
      csrfToken: "c".repeat(43),
    }),
  }));

  await page.goto("/account-deletion");

  await expect(page).toHaveURL(`${baseUrl}/account-deletion`);
  await expect(page.getByRole("heading", { name: "Verilerin siliniyor" })).toBeVisible();
  await expect(page.getByText("En geç 20.10.2026")).toBeVisible();
  const browserSurface = await page.evaluate(() => [
    document.documentElement.outerHTML,
    JSON.stringify(Object.entries(localStorage)),
    JSON.stringify(Object.entries(sessionStorage)),
    window.location.href,
  ].join("\n"));
  expect(browserSurface).not.toContain(receipt);
});

// The three steps fit a 375 px phone: no label is cut, and the last day is
// written once.
test("deletion status steps fit a 375 px screen", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "phone-only assertion");
  await page.setViewportSize({ width: 375, height: 812 });
  await context.addCookies([{
    name: "__Host-sky-account-delete-receipt",
    value: `adr_${"r".repeat(43)}`,
    url: baseUrl,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  }]);
  await page.route("**/api/account/deletion/status", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      status: "manual_intervention",
      partial: true,
      requestedAt: "2026-09-20T12:00:01.000Z",
      updatedAt: "2026-09-20T12:00:02.000Z",
      completedAt: null,
      awaitingManualStep: true,
      csrfToken: "c".repeat(43),
    }),
  }));

  await page.goto("/account-deletion");

  await expect(page.getByRole("heading", { name: "Verilerin siliniyor" })).toBeVisible();
  await expect(page.getByText(/En geç/)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Yeniden dene" })).toHaveCount(0);
  const labels = page.locator('[data-slot="stepper"] li p');
  await expect(labels).toHaveText(["Talep alındı", "Siliniyor", "Tamamlandı"]);
  const cut = await labels.evaluateAll((nodes) => nodes
    .filter((node) => node.scrollWidth > node.clientWidth)
    .map((node) => node.textContent));
  await testInfo.attach("account-deletion-375", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(cut).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("uncertain native deletion submit navigates to sessionless recovery without losing its receipt", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only navigation regression");
  const localReceipt = "l".repeat(43);
  await context.addCookies([{
    name: "__Host-sky-account-delete-receipt",
    value: localReceipt,
    url: baseUrl,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  }]);
  await page.route("**/api/account/deletion/status", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "unavailable" }),
  }));
  await page.route("**/api/account/deletion", (route) => route.fulfill({
    status: 303,
    headers: {
      location: "/account-deletion?recovery=1",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
    body: "",
  }));
  // The page's own first read says it runs; the network need not go idle in `next dev`
  const firstRead = page.waitForResponse((response) => response.url().endsWith("/api/account/deletion/status"));
  await page.goto("/account-deletion");
  expect((await firstRead).status()).toBe(503);
  // The first 503 already shows the recovery UI. Prove the form actually navigated.
  const [redirect] = await Promise.all([
    page.waitForResponse((response) =>
      response.url() === `${baseUrl}/api/account/deletion` &&
      response.request().method() === "POST" && response.request().isNavigationRequest(),
    ),
    submitInjectedForm(page, "/api/account/deletion", `${baseUrl}/account-deletion?recovery=1`),
  ]);
  expect(redirect.status()).toBe(303);
  await expect(page.getByRole("heading", { name: "Durum yüklenemedi" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Yeniden kontrol et" })).toBeVisible();
  expect(await page.content()).not.toContain(localReceipt);
  expect((await context.cookies()).find(
    (cookie) => cookie.name === "__Host-sky-account-delete-receipt",
  )?.value).toBe(localReceipt);
});

test("native deletion errors return to branded actionable recovery UI", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only navigation regression");
  await installAuthenticatedSession(context, `delete-errors-${testInfo.retry}`);
  await page.route("**/api/account/deletion", (route) => route.fulfill({
    status: 303,
    headers: {
      location: "/delete-account?deletionError=sudo_rejected",
      "cache-control": "no-store",
    },
    body: "",
  }));
  await gotoAuthenticatedPage(page, "/delete-account");
  await submitInjectedForm(page, "/api/account/deletion", /\/delete-account\?deletionError=sudo_rejected$/);
  await expect(page.getByRole("status")).toContainText("hesabında değişiklik yapılmadı");
  await page.unroute("**/api/account/deletion");

  await page.route("**/api/account/deletion", (route) => route.fulfill({
    status: 303,
    headers: {
      location: "/delete-account?deletionError=proof_expired",
      "cache-control": "no-store",
    },
    body: "",
  }));
  await submitInjectedForm(page, "/api/account/deletion", /\/delete-account\?deletionError=proof_expired$/);
  await expect(page.getByRole("status")).toContainText("Doğrulamanın süresi doldu");
  await gotoAuthenticatedPage(page, "/delete-account?deletionError=confirmation_mismatch");
  await expect(page.getByRole("status")).toContainText("Onay metni eşleşmedi. Yeniden dene.");
  expect(await page.content()).not.toContain("provider unavailable");
});

test("mobile protected pages preserve the safe return path without a session", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only assertion");
  await armLoginHopGuard(context);
  await page.goto("/sessions");

  await expect(page).toHaveURL(/\/login\?returnTo=%2Fsessions$/);
  await expect(page.getByRole("link", { name: "SKY LAB ile giriş yap" })).toHaveAttribute(
    "href",
    "/api/auth/login?returnTo=%2Fsessions",
  );
});

test("a session that is over brings the person back to the page they asked for", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await armLoginHopGuard(context);
  // The cookie of a session the server no longer has
  await context.addCookies([
    { name: sessionCookieName, value: randomBytes(32).toString("base64url"), url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" },
  ]);
  for (const [address, returnTo] of [["/sessions", "/sessions"], ["/email?intent=add-personal&next=https://attacker.invalid", "/email?intent=add-personal"]]) {
    await page.goto(address!);
    await expect(page.getByRole("link", { name: "SKY LAB ile giriş yap" })).toHaveAttribute(
      "href",
      `/api/auth/login?returnTo=${encodeURIComponent(returnTo!)}`,
    );
  }
});

test("retired native handoff endpoints answer 404 instead of a login form", async ({ playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one assembled-server assertion is sufficient");
  const request = await playwright.request.newContext({
    baseURL: baseUrl,
    ignoreHTTPSErrors: true,
  });

  try {
    // The optimized server's headers are asserted by `pnpm test:retired-handoff`; `next dev` sets its own.
    const handoff = await request.get(`/handoff?code=${"p".repeat(43)}`, { maxRedirects: 0 });
    expect(handoff.status()).toBe(404);

    for (const path of ["/v1/native-handoff", "/internal/v1/native-handoff/redeem"]) {
      const response = await request.post(path, {
        maxRedirects: 0,
        headers: { authorization: "Bearer a.b.c", "content-type": "application/json" },
        data: "{}",
      });
      expect(response.status(), path).toBe(404);
    }
  } finally {
    await request.dispose();
  }
});

test("/internal answers a bare 404 before auth, also through the edge", async ({ playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one assembled-server assertion is sufficient");
  const request = await playwright.request.newContext({
    baseURL: baseUrl,
    ignoreHTTPSErrors: true,
  });
  const edgeHeaders = {
    "x-forwarded-for": "203.0.113.7",
    "x-forwarded-proto": "https",
    "x-real-ip": "203.0.113.7",
    forwarded: "for=203.0.113.7;proto=https",
  };

  try {
    for (const response of [
      await request.get("/internal/v1/x", { maxRedirects: 0 }),
      await request.get("/internal/v1/x", { maxRedirects: 0, headers: edgeHeaders }),
      await request.post("/internal/v1/native-handoff/redeem", {
        maxRedirects: 0,
        headers: { ...edgeHeaders, "content-type": "application/json" },
        data: "{}",
      }),
    ]) {
      expect(response.status(), response.url()).toBe(404);
      expect(response.headers().location, response.url()).toBeUndefined();
      expect(await response.text(), response.url()).toBe("");
    }
  } finally {
    await request.dispose();
  }
});

test("/.well-known is answered by the app, never by the login redirect", async ({ playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one assembled-server assertion is sufficient");
  const request = await playwright.request.newContext({
    baseURL: baseUrl,
    ignoreHTTPSErrors: true,
  });

  try {
    // The browser-test servers carry no Mobile Lab values, so both files are unpublished.
    for (const path of ["/.well-known/assetlinks.json", "/.well-known/apple-app-site-association"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
      expect(response.headers().location, path).toBeUndefined();
    }
  } finally {
    await request.dispose();
  }
});

test("desktop account shell keeps navigation, skip link, and rotates its secure session", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const { handle: originalHandle, tokenCanaries } = await installAuthenticatedSession(
    context,
    `${testInfo.project.name}-${testInfo.retry}`,
    { includeRefreshToken: true },
  );
  const assertTokensStayedServerSide = monitorTokenCanaries(page, tokenCanaries);
  const errors = failOnPageErrors(page);
  await mockSecurityInventory(page);
  let refreshRequests = 0;
  let refreshResponses = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/session/refresh")) refreshRequests += 1;
  });
  page.on("response", (response) => {
    if (response.url().endsWith("/api/auth/session/refresh")) refreshResponses += 1;
  });
  await page.clock.install();
  await gotoAuthenticatedPage(page, "/");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Hesap ayarları" })).toBeVisible();
  // The account button at the top right, as in every SKY LAB product (Entra order: name, chevron, avatar)
  await expect(page.getByRole("banner").getByRole("button", { name: /^Hesap/ })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "İçeriğe geç" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  await expect(page).toHaveURL(/\/#main-content$/);

  await expect.poll(async () => {
    const cookie = (await context.cookies(baseUrl)).find(
      (candidate) => candidate.name === sessionCookieName,
    );
    return cookie?.value;
  }).not.toBe(originalHandle);
  const rotatedCookie = (await context.cookies(baseUrl)).find(
    (candidate) => candidate.name === sessionCookieName,
  );
  expect(rotatedCookie).toMatchObject({
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  });

  await expect.poll(() => refreshRequests).toBeGreaterThanOrEqual(1);
  const requestsBeforeInterval = refreshRequests;
  const responsesBeforeInterval = refreshResponses;
  await page.clock.fastForward(5 * 60 * 1_000);
  await expect.poll(() => refreshRequests).toBeGreaterThan(requestsBeforeInterval);
  await expect.poll(() => refreshResponses).toBeGreaterThan(responsesBeforeInterval);

  await page.getByRole("navigation", { name: "Hesap ayarları" })
    .getByRole("link", { name: "Parola ve güvenlik" })
    .click();
  await expect(page).toHaveURL(/\/security$/);
  await expect(page.getByRole("heading", { level: 1, name: "Parola ve güvenlik" })).toBeVisible();
  await assertTokensStayedServerSide();
  expect(errors).toEqual([]);
});

test("phones open every page from Hesap Merkezi's list and go back with the arrow, the account at the top right", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only assertion");
  await installAuthenticatedSession(context, `${testInfo.project.name}-${testInfo.retry}`);
  // Cihazlar and Parola ve güvenlik read the realm in the browser; the seeded session has nothing there to read
  await page.route("**/api/account/sessions", (route) => route.request().method() === "GET"
    ? route.fulfill({ json: { sessions: [], csrfToken: "session-bound-csrf" } })
    : route.fallback());
  await mockSecurityInventory(page);
  // Let the shell's first refresh rotate the handle before the in-app moves below
  await gotoAuthenticatedPage(page, "/sessions");

  await expect(page.getByRole("heading", { level: 1, name: "Cihazlar" })).toBeVisible();
  // No tabs and no side menu on a phone (Meta's Accounts Center): the arrow leads back
  await expect(page.getByRole("navigation", { name: "Hesap bölümleri" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Hesap ayarları" })).toBeHidden();
  const account = page.getByRole("banner").getByRole("button", { name: /^Hesap/ });
  await expect(account).toBeVisible();
  const accountBox = (await account.boundingBox())!;
  expect(accountBox.width).toBeGreaterThanOrEqual(36);
  expect(accountBox.x + accountBox.width).toBeGreaterThan(page.viewportSize()!.width - 60);

  const toSection = page.getByRole("main").getByRole("link", { name: "Geri: Parola ve güvenlik" });
  await expect(toSection).toHaveAttribute("href", "/security");
  const arrow = (await toSection.boundingBox())!;
  expect(arrow.width).toBeGreaterThanOrEqual(44);
  expect(arrow.height).toBeGreaterThanOrEqual(44);
  await toSection.click();
  await expect(page).toHaveURL(/\/security$/);
  await expect(page.getByRole("heading", { level: 1, name: "Parola ve güvenlik" })).toBeVisible();

  await page.getByRole("main").getByRole("link", { name: "Geri: Hesap Merkezi" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: "Hesap Merkezi" })).toBeVisible();
  const list = page.getByRole("navigation", { name: "Hesap ayarları" });
  await expect(list).toBeVisible();
  // The page slid in from the left; measure where it settles
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
  const rows = list.getByRole("link");
  await expect(rows.first()).toHaveAttribute("href", "/personal-info");
  // The link's press area is the whole row (its ::after covers the list item)
  for (const row of await list.getByRole("listitem").all()) {
    const box = (await row.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(56);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await list.getByRole("link", { name: /^Veri ve gizlilik/ }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { level: 1, name: "Veri ve gizlilik" })).toBeVisible();
});

test("session management confirms a revoke and keeps the current browser signed in", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `sessions-${testInfo.retry}`);
  const reference = "s".repeat(43);
  const csrfToken = "e2e-session-bound-csrf";
  const current = {
    reference: null,
    startedAt: "2026-09-20T08:00:00.000Z",
    lastAccessAt: "2026-09-20T10:00:00.000Z",
    expiresAt: "2026-09-20T16:00:00.000Z",
    browser: "Chrome/140.0",
    current: true,
    device: { name: "MacBook", operatingSystem: "macOS", operatingSystemVersion: "15.6", mobile: false },
  };
  const other = {
    reference,
    startedAt: "2026-09-19T08:00:00.000Z",
    lastAccessAt: "2026-09-19T10:00:00.000Z",
    expiresAt: "2026-09-20T16:00:00.000Z",
    browser: "Mobile Safari/26.0",
    current: false,
    device: { name: "iPhone", operatingSystem: "iOS", operatingSystemVersion: "26.0", mobile: true },
  };
  let sessions = [current, other];
  let revokeHeaders: Record<string, string> | undefined;
  let revokeStatus: number | undefined;
  let bulkRevokeStatus: number | undefined;
  page.on("response", (response) => {
    if (
      response.request().method() === "DELETE" &&
      new URL(response.url()).pathname === `/api/account/sessions/${reference}`
    ) revokeStatus = response.status();
    if (
      response.request().method() === "DELETE" &&
      new URL(response.url()).pathname === "/api/account/sessions"
    ) bulkRevokeStatus = response.status();
  });
  await page.route(/\/api\/account\/sessions(?:\/[^/?]+)?(?:\?.*)?$/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === "/api/account/sessions") {
      await route.fulfill({ json: { sessions, csrfToken } });
      return;
    }
    if (request.method() === "DELETE" && url.pathname === `/api/account/sessions/${reference}`) {
      revokeHeaders = await request.allHeaders();
      sessions = [current];
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.method() === "DELETE" && url.pathname === "/api/account/sessions") {
      sessions = [current];
      await route.fulfill({ status: 204 });
      return;
    }
    await route.abort();
  });

  await page.goto("/sessions");
  const currentDevice = page.getByRole("button", { name: "MacBook", exact: true });
  const otherDevice = page.getByRole("button", { name: "iPhone", exact: true });
  await expect(currentDevice).toHaveAccessibleDescription("Chrome · Bu cihaz");
  await expect(otherDevice).toBeVisible();
  expect(await page.locator("body").textContent()).not.toContain(reference);

  // A device opens its details; signing it out there asks first
  const askSignOut = async () => {
    await otherDevice.click();
    await page.getByRole("dialog", { name: "iPhone" }).getByRole("button", { name: "Bu cihazdan çıkış yap" }).click();
  };
  await askSignOut();
  const dialog = page.getByRole("alertdialog", { name: "Çıkış yap", exact: true });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Vazgeç" })).toBeFocused();
  // A click on a link behind the backdrop neither closes the question nor reaches the link.
  const behind = page.locator(".shell-nav a").first();
  const behindBox = await behind.boundingBox();
  expect(behindBox).not.toBeNull();
  await behind.evaluate((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      link.setAttribute("data-e2e-clicked", "true");
    });
  });
  await page.mouse.click(behindBox!.x + behindBox!.width / 2, behindBox!.y + behindBox!.height / 2);
  await expect(dialog).toBeVisible();
  await expect(behind).not.toHaveAttribute("data-e2e-clicked", "true");
  await expect(page).toHaveURL(/\/sessions$/);
  // The focus guards hand focus back a frame later, hence the poll.
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press("Tab");
    await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(otherDevice).toBeFocused();

  await askSignOut();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Çıkış yap", exact: true }).click();

  await expect.poll(() => revokeStatus).toBe(204);
  const singleSuccess = page.getByRole("status").filter({ hasText: "Çıkış yapıldı." });
  await expect(singleSuccess).toBeVisible();
  await expect(singleSuccess).toBeFocused();
  await expect(otherDevice).toBeHidden();
  await expect(currentDevice).toBeVisible();
  expect(revokeHeaders?.["x-csrf-token"]).toBe(csrfToken);
  expect(revokeHeaders?.origin).toBe(baseUrl);
  expect(
    (await context.cookies(baseUrl)).find((cookie) => cookie.name === sessionCookieName),
  ).toBeDefined();

  sessions = [current, other];
  await page.reload();
  const bulkTrigger = page.getByRole("button", { name: "Diğer cihazlardan çıkış yap" });
  await bulkTrigger.click();
  const bulkDialog = page.getByRole("alertdialog", { name: "Diğer cihazlardan çıkış yap" });
  await bulkDialog.getByRole("button", { name: "Diğer cihazlardan çıkış yap" }).click();

  await expect.poll(() => bulkRevokeStatus).toBe(204);
  const bulkSuccess = page.getByRole("status").filter({ hasText: "Diğer cihazlardan çıkış yapıldı." });
  await expect(bulkSuccess).toBeVisible();
  // The action button carries the trigger's name until the closing dialog has left the page.
  await expect(bulkDialog).toBeHidden();
  await expect(bulkSuccess).toBeFocused();
  await expect(bulkTrigger).toHaveCount(0);
});

test("reduced motion removes ambient animation in the authenticated shell", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "reduced-motion", "reduced-motion-only assertion");
  await installAuthenticatedSession(context, `${testInfo.project.name}-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  await page.goto("/");

  const duration = await page.locator(".skip-link").evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).transitionDuration),
  );
  expect(duration).toBeLessThanOrEqual(0.001);

  // skylcn's loader, as it renders: under reduced motion its mark stands still and whole.
  await page.evaluate(() => {
    const loader = document.createElement("span");
    loader.className = "skylcn-loader";
    loader.dataset.testid = "reduced-motion-loader";
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    mark.classList.add("skylcn-loader-mark");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("data-group", "1");
    mark.append(path);
    loader.append(mark);
    document.body.append(loader);
  });
  const loaderPath = page.locator("[data-testid=reduced-motion-loader] path");
  const loaderStyle = await loaderPath.evaluate((element) => {
    const style = getComputedStyle(element);
    return { animation: style.animationName, opacity: style.opacity };
  });
  expect(loaderStyle.animation).toBe("none");
  expect(loaderStyle.opacity).toBe("1");
  expect(errors).toEqual([]);
});

test("browser logout validates the form proof, clears the cookie, and hard-deletes the session", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const { sessionId } = await installAuthenticatedSession(
    context,
    `logout-${testInfo.retry}`,
  );
  await gotoAuthenticatedPage(page, "/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const logoutRequestPromise = page.waitForRequest((request) =>
    request.url().endsWith("/api/auth/logout"),
  );
  const logoutResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith("/api/auth/logout"),
  );
  // The account menu at the top right, as in every SKY LAB product
  await page.getByRole("banner").getByRole("button", { name: /^Hesap/ }).click();
  await page.getByRole("menuitem", { name: "Çıkış yap" }).click();
  const logoutRequest = await logoutRequestPromise;
  const logoutResponse = await logoutResponsePromise;
  const logoutHeaders = await logoutRequest.allHeaders();

  expect(logoutHeaders["origin"]).toBe(baseUrl);
  expect(logoutHeaders["sec-fetch-site"]).toBe("same-origin");
  expect(logoutResponse.status()).toBe(303);

  await expect(page).toHaveURL(/\/login\?loggedOut=1$/);
  await expect(page.getByText("Çıkış yapıldı.")).toBeVisible();
  expect(
    (await context.cookies(baseUrl)).find((cookie) => cookie.name === sessionCookieName),
  ).toBeUndefined();
  await expect.poll(() => sessionExists(sessionId)).toBe(false);
});

test("blocked session is revoked and clears its stale cookie without a redirect loop", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const fixture = await installAuthenticatedSession(
    context,
    `blocked-${testInfo.retry}`,
  );
  await setSubjectGateMarker(fixture.subject, "1");
  let cleanupRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/session/end")) cleanupRequests += 1;
  });

  await page.goto("/");

  await expect(page).toHaveURL(/\/login\?sessionEnded=1$/);
  // The session scene: one of its drawings' titles, and its button signs in again
  await expect(page.getByRole("heading", { level: 1, name: /^(Oturumun kapandı|Oturumun süresi doldu|Uzun süre ayrı kaldın)$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute("href", /^\/api\/auth\/login\?returnTo=/);
  expect(cleanupRequests).toBe(1);
  expect(
    (await context.cookies(baseUrl)).find((cookie) => cookie.name === sessionCookieName),
  ).toBeUndefined();
  await expect.poll(async () => (await sessionState(fixture.sessionId))?.revoked_at !== null).toBe(true);
});

test("malformed gate state returns retryable 503 without touching the session", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const fixture = await installAuthenticatedSession(
    context,
    `unavailable-${testInfo.retry}`,
  );
  const before = await sessionState(fixture.sessionId);
  await setSubjectGateMarker(fixture.subject, "unexpected");

  const unavailableResponse = page.waitForResponse((candidate) =>
    candidate.url().endsWith("/api/auth/unavailable"),
  );
  await page.goto("/");
  const response = await unavailableResponse;

  await expect(page).toHaveURL(/\/api\/auth\/unavailable$/);
  await expect(page.getByRole("heading", { name: "Sunucumuz yerinde yok" })).toBeVisible();
  expect(response?.headers()["content-security-policy"]).toMatch(/^default-src 'none'; style-src 'sha256-/);
  expect(response?.status()).toBe(503);
  expect(response?.headers()["cache-control"]).toBe("no-store");
  expect(response?.headers()["retry-after"]).toBe("3");
  const after = await sessionState(fixture.sessionId);
  expect(after?.last_seen_at).toEqual(before?.last_seen_at);
  expect(after?.idle_expires_at).toEqual(before?.idle_expires_at);
  expect(after?.revoked_at).toBeNull();
});

const mockCoreUrl = `https://127.0.0.1:${process.env.E2E_MOCK_CORE_PORT ?? "3101"}`;

/** A session whose token core accepts (audience `core`), as the club-profile tests seed it. */
async function installCoreSession(context: BrowserContext, label: string) {
  const fixture = await seedAuthenticatedSession(label, { contractToken: true });
  await context.addCookies([
    { name: sessionCookieName, value: fixture.handle, url: baseUrl, httpOnly: true, secure: true, sameSite: "Lax" },
  ]);
  return fixture;
}

test("the brand opens the other SKY LAB apps core lists, and Uygulamalar opens them too", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name === "reduced-motion", "desktop and mobile layouts");
  const fixture = await installCoreSession(context, `launcher-${testInfo.project.name}-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const errors = failOnPageErrors(page);
  try {
    // Set before the first page: Account Center holds a person's list for a minute
    const seeded = await inspector.put(`${mockCoreUrl}/__e2e/shell/${encodeURIComponent(fixture.subject)}`, {
      data: { apps: ["admin", "mail", "account"] },
    });
    expect(seeded.ok()).toBe(true);
    await page.goto("/");

    const banner = page.getByRole("banner");
    const launcher = banner.getByRole("button", { name: "SKY LAB Hesap, uygulamalar" });
    await expect(launcher).toBeVisible();
    await expect(banner.getByRole("link", { name: "Hesap, ana sayfa" })).toHaveCount(0);
    // The account button is still the only "Hesap…" button at the top right
    await expect(banner.getByRole("button", { name: /^Hesap/ })).toHaveCount(1);
    // From the keyboard: open, Escape, and the focus is back on the button
    await launcher.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "SKY LAB uygulamaları" });
    await expect(menu).toBeVisible();
    await escapeFrom(menu);
    await expect(menu).toBeHidden();
    await expect(launcher).toBeFocused();

    await launcher.click();
    await expect(menu.getByRole("menuitem")).toHaveText([
      "YönetimÜyeler ve etkinlikler",
      "MailKulüp e-postası",
      "Hesap merkezi (şu an)Profil, giriş ve güvenlik",
    ]);
    await expect(menu.getByRole("menuitem", { name: /^Hesap merkezi/ })).toHaveAttribute("aria-current", "true");
    await expect(menu.getByRole("menuitem", { name: /^Yönetim/ })).toHaveAttribute("href", "https://admin.yildizskylab.com");
    await expect(menu.getByRole("menuitem", { name: /^Mail/ })).toHaveAttribute("href", "https://mail.yildizskylab.com");
    await expect(menu.getByRole("menuitem", { name: /^Hesap merkezi/ })).not.toHaveAttribute("href", /./);
    await escapeFrom(menu);

    await page.goto("/apps");
    const card = page.getByRole("region", { name: "Uygulamaları aç" });
    await expect(card.getByRole("link")).toHaveText(["Yönetim", "Mail"]);
    await expect(card.getByRole("link", { name: /^Mail/ })).toHaveAttribute("href", "https://mail.yildizskylab.com");
    // Two pages within the minute: core was asked once
    expect((await (await inspector.get(`${mockCoreUrl}/__e2e/shell/${encodeURIComponent(fixture.subject)}`)).json()).calls).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await inspector.dispose();
  }
});

test("without core's list the brand stays the plain link home and Uygulamalar has no open card", async ({ context, page, playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  const fixture = await installCoreSession(context, `launcher-down-${testInfo.retry}`);
  const inspector = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  try {
    await inspector.put(`${mockCoreUrl}/__e2e/shell/${encodeURIComponent(fixture.subject)}`, { data: { status: 503 } });
    await page.goto("/apps");
    const banner = page.getByRole("banner");
    await expect(banner.getByRole("link", { name: "Hesap, ana sayfa" })).toHaveAttribute("href", "/");
    await expect(banner.getByRole("button", { name: "SKY LAB Hesap, uygulamalar" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Yetkiler" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Uygulamaları aç" })).toHaveCount(0);
  } finally {
    await inspector.dispose();
  }
});

test("a page opened before its prefetch is ready is still announced by its title", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installCoreSession(context, `page-title-${testInfo.retry}`);
  // As on a slow connection: the menu's pages are not in the browser yet when the person clicks.
  await page.route("**/*", (route) =>
    route.request().headers()["next-router-prefetch"] ? route.abort() : route.fallback());
  await page.goto("/");
  await page.evaluate(() => { (window as { sameDocument?: boolean }).sameDocument = true; });

  const menu = page.getByRole("navigation", { name: "Hesap ayarları" });
  // Next.js reads the title once, while the page is still loading, into its live region.
  const announced = () => page.evaluate(
    () => document.querySelector("next-route-announcer")?.shadowRoot?.textContent,
  );
  for (const name of ["Kişisel bilgiler", "Veri ve gizlilik"]) {
    await menu.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    expect(await announced()).toBe(`${name} | SKY LAB Hesap Merkezi`);
    await expect(page.locator("title")).toHaveCount(1);
    await expect(page).toHaveTitle(`${name} | SKY LAB Hesap Merkezi`);
  }
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);
});

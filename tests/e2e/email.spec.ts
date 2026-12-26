import AxeBuilder from "@axe-core/playwright";
import { devices } from "@playwright/test";
import type { BrowserContext, Page, Request as PlaywrightRequest, Route } from "@playwright/test";
import { seedAuthenticatedSession } from "./auth-session";
import { escapeFrom, expect, settled, test } from "./browser-test";

/**
 * The e-mail page ("E-posta", under Kişisel bilgiler) in the browser: adding a Personal
 * e-mail behind the real Sudo mode dialog, typing the mailed six-digit code
 * into the same page, switching the Primary e-mail, removing the personal
 * address, and the wrong / exhausted / expired / rate-limited code answers.
 * The BFF routes under `/api/account/email*` and `/api/account/sudo/*` are
 * answered by `page.route` in the shapes `src/server/email/routes.ts` and
 * `src/server/auth/sudo-routes.ts` produce (the handlers themselves, their
 * SPI calls and their log redaction are covered by their unit tests against
 * the sky-account fixtures); the session, shell, page, forms and dialogs run
 * for real. The mailed code itself only exists at the Keycloak harness's
 * mail sink, so these tests stand in for it with a fixed code.
 */

/**
 * A page under Kişisel bilgiler, the way a person reaches it: the sub-page's link back to its
 * section, then the section's row. Works on phones too, where the section menu is tabs.
 */
async function openFromPersonalInfo(page: Page, href: "/identity" | "/email") {
  await page.getByRole("main").getByRole("link", { name: "Geri: Kişisel bilgiler" }).click();
  await expect(page).toHaveURL(`${baseUrl}/personal-info`);
  await page.getByRole("main").locator(`a[href="${href}"]`).first().click();
  await expect(page).toHaveURL(`${baseUrl}${href}`);
}

const baseUrl = "https://127.0.0.1:3100";
const keycloakHost = "e.yildizskylab.com";
const sessionCookieName = "__Host-sky-account";
const csrfToken = "e2e-email-csrf";
const sudoPassword = "hunter2-correct-horse-staple";
const mailedCode = "482913";
const schoolEmail = "ada@std.yildiz.edu.tr";
const personalEmail = "ada.lovelace@example.com";

type EmailState = {
  email: string | null;
  emailVerified: boolean;
  primary: "school" | "personal" | "none";
  schoolEmail: string | null;
  verifiedYtu: boolean;
  personalEmail: string | null;
  personalEmailVerified: boolean;
};

const verifiedSchoolOnly: EmailState = {
  email: schoolEmail,
  emailVerified: true,
  primary: "school",
  schoolEmail,
  verifiedYtu: true,
  personalEmail: null,
  personalEmailVerified: false,
};

async function installAuthenticatedSession(context: BrowserContext, label: string) {
  const fixture = await seedAuthenticatedSession(label);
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

async function gotoEmail(page: Page) {
  const refresh = page.waitForResponse((response) => response.url().endsWith("/api/auth/session/refresh"));
  const response = await page.goto("/email");
  expect((await refresh).status()).toBe(204);
  // A code still waiting opens its dialog on load, over a page hidden from the accessibility tree
  await expect(page.getByRole("heading", { level: 1, name: "E-posta", includeHidden: true })).toBeVisible();
  await expect(page.getByText("Okul e-postası", { exact: true }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  return response;
}

/** Wrong codes, refusals and the sudo challenge answer 4xx on purpose; the browser logs those as resource errors. */
const expectedRejectionLog = /Failed to load resource: the server responded with a status of (?:400|404|409|428|429)/;

function failOnPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !expectedRejectionLog.test(message.text())) errors.push(message.text());
  });
  return errors;
}

function recordRequests(page: Page) {
  const requests: PlaywrightRequest[] = [];
  page.on("request", (request) => requests.push(request));
  return {
    hosts: () => new Set(requests.map((request) => new URL(request.url()).hostname)),
    urls: () => requests.map((request) => request.url()),
  };
}

type WaitingChange = { address: string; expiresAt: string; attemptsLeft: number };

/** The BFF adds the seconds left, counted on its own clock, to both the change-request answer and the pending read. */
function withSecondsLeft<T extends { expiresAt: string }>(value: T) {
  return { ...value, secondsLeft: Math.max(0, Math.min(600, Math.ceil((Date.parse(value.expiresAt) - Date.now()) / 1_000))) };
}

function codeSent() {
  return withSecondsLeft({ expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() });
}

/**
 * The e-mail read and the pending-change read, answered from mutable records
 * so a re-read after a change (or a reload) shows the server's state.
 */
async function mockEmail(page: Page, state: EmailState, waiting: { current: WaitingChange | null } = { current: null }) {
  await page.route("**/api/account/email", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ json: { ...state, csrfToken } });
  });
  await page.route("**/api/account/email/pending", (route) => route.fulfill({
    json: { pending: waiting.current && withSecondsLeft(waiting.current) },
  }));
  return waiting;
}

/** The identity read of the same person, so the identity page's summary can be checked against the same record. */
async function mockIdentity(page: Page, state: EmailState) {
  await page.route("**/api/account/identity", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      json: {
        firstName: "Ada",
        lastName: "Lovelace",
        nameLocked: state.verifiedYtu,
        username: "ada.lovelace",
        usernameChangeAvailableAt: null,
        verifiedYtu: state.verifiedYtu,
        schoolEmail: state.schoolEmail,
        email: state.email,
        emailVerified: state.emailVerified,
        csrfToken,
      },
    });
  });
}

async function mockSudo(page: Page) {
  const proofs: unknown[] = [];
  await page.route("**/api/account/sudo/methods", (route) => route.fulfill({
    json: { methods: ["password"], fallback: null, active: null, csrfToken },
  }));
  await page.route("**/api/account/sudo/password", async (route) => {
    proofs.push(route.request().postDataJSON());
    await route.fulfill({ json: { method: "password", expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() } });
  });
  return proofs;
}

async function completeSudoDialog(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Kimliğini doğrula" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Parola" }).fill(sudoPassword);
  await dialog.getByRole("button", { name: "Doğrula" }).click();
  await expect(dialog).toBeHidden();
}

const sudoChallenge = { error: "sudo_required", reason: "missing", methods: ["password"], fallback: null };

type Mutation = { method: string; path: string; headers: Record<string, string>; body: unknown };

async function recordMutation(route: Route, mutations: Mutation[]) {
  const request = route.request();
  mutations.push({
    method: request.method(),
    path: new URL(request.url()).pathname,
    headers: await request.allHeaders(),
    body: request.postData() ? request.postDataJSON() : null,
  });
}

/** The personal address's row opens its dialog; changing and removing start there. */
async function openPersonal(page: Page, action: "Değiştir" | "Kaldır") {
  await page.getByRole("button", { name: "Kişisel e-posta", exact: true }).click();
  await page.getByRole("dialog", { name: "Kişisel e-posta", exact: true }).getByRole("button", { name: action }).click();
}

async function openAddForm(page: Page) {
  await page.getByRole("button", { name: "Kişisel e-posta ekle" }).click();
  const form = page.getByRole("form", { name: "Kişisel e-posta ekle" });
  await expect(form).toBeVisible();
  return form;
}

async function requestCode(page: Page, address: string) {
  const form = await openAddForm(page);
  await form.getByLabel("E-posta adresi").fill(address);
  await form.getByRole("button", { name: "Kod gönder" }).click();
  return form;
}

test("add → code → confirm → primary switch → remove, with the identity summary following the primary", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-flow-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  const network = recordRequests(page);
  const state: EmailState = { ...verifiedSchoolOnly };
  let pendingAddress: string | null = null;
  await mockEmail(page, state);
  await mockIdentity(page, state);
  const proofs = await mockSudo(page);
  const mutations: Mutation[] = [];

  await page.route("**/api/account/email/change-request", async (route) => {
    await recordMutation(route, mutations);
    // The first request is deliberately answered 428: the real Sudo mode dialog opens, then the same body is retried.
    if (mutations.filter(({ path }) => path.endsWith("/change-request")).length === 1) {
      await route.fulfill({ status: 428, json: sudoChallenge });
      return;
    }
    pendingAddress = (route.request().postDataJSON() as { address: string }).address;
    await route.fulfill({ status: 202, json: codeSent() });
  });
  await page.route("**/api/account/email/confirm", async (route) => {
    await recordMutation(route, mutations);
    const { code } = route.request().postDataJSON() as { code: string };
    if (code !== mailedCode || pendingAddress === null) {
      await route.fulfill({ status: 400, json: { error: "invalid_code", detail: "Doğrulama kodu yanlış. 4 deneme hakkın kaldı.", attemptsLeft: 4 } });
      return;
    }
    state.personalEmail = pendingAddress;
    state.personalEmailVerified = true;
    pendingAddress = null;
    await route.fulfill({ status: 204 });
  });
  await page.route("**/api/account/email/primary", async (route) => {
    await recordMutation(route, mutations);
    const { which } = route.request().postDataJSON() as { which: "school" | "personal" };
    state.primary = which;
    state.email = which === "school" ? state.schoolEmail : state.personalEmail;
    await route.fulfill({ status: 204 });
  });
  await page.route("**/api/account/email/personal", async (route) => {
    await recordMutation(route, mutations);
    if (state.primary === "personal") {
      state.primary = "school";
      state.email = state.schoolEmail;
    }
    state.personalEmail = null;
    state.personalEmailVerified = false;
    await route.fulfill({ status: 204 });
  });

  // The page is reachable from the account navigation.
  await page.goto("/identity");
  await openFromPersonalInfo(page, "/email");
  await expect(page.getByRole("heading", { level: 1, name: "E-posta" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Add: the address, Sudo mode, then the code panel in the same page.
  await requestCode(page, `  ${personalEmail.toUpperCase()} `);
  await completeSudoDialog(page);
  const codeForm = page.getByRole("form", { name: "Doğrulama kodunu gir" });
  await expect(codeForm).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Doğrulama kodunu gir" })).toContainText(`${personalEmail} adresine 6 haneli bir kod gönderdik.`);
  await expect(codeForm.getByRole("timer")).toHaveText(/Kalan süre: (?:10:00|9:\d{2})/);
  const codeInput = codeForm.getByLabel("Doğrulama kodu");
  await expect(codeInput).toBeFocused();
  await codeInput.fill(`${mailedCode.slice(0, 3)} ${mailedCode.slice(3)}`);
  await codeForm.getByRole("button", { name: "Doğrula" }).click();
  const added = page.getByRole("status").filter({ hasText: `${personalEmail} doğrulandı.` });
  await expect(added).toBeFocused();
  await expect(codeForm).toBeHidden();
  await expect(page.getByText(personalEmail, { exact: true }).first()).toBeVisible();

  // Primary: the sudo proof is still fresh, so no second dialog.
  const primary = page.getByRole("group", { name: "Birincil e-posta" });
  await expect(primary.getByRole("radio", { name: /Okul e-postası/ })).toBeChecked();
  await primary.getByRole("radio", { name: /Kişisel e-posta/ }).check();
  await page.getByRole("button", { name: "Kaydet", exact: true }).click();
  const switched = page.getByRole("status").filter({ hasText: "Birincil adresin artık" });
  await expect(switched).toContainText(`Birincil adresin artık ${personalEmail}.`);
  await expect(page.getByRole("group", { name: "Birincil e-posta" }).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();

  // The identity summary shows the new primary.
  await openFromPersonalInfo(page, "/identity");
  await expect(page.getByRole("heading", { level: 1, name: "Kimlik" })).toBeVisible();
  await expect(page.getByRole("link", { name: "E-posta", exact: true })).toHaveAccessibleDescription(personalEmail);
  await page.getByRole("link", { name: "E-posta", exact: true }).click();
  await expect(page).toHaveURL(`${baseUrl}/email`);

  // Remove: the confirmation states that the school address takes over.
  await openPersonal(page, "Kaldır");
  const dialog = page.getByRole("dialog", { name: "Kişisel e-posta kaldırılsın mı?" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(0);
  await expect(dialog).toContainText("Birincil adresin okul e-postan olacak.");
  await dialog.getByRole("button", { name: "Kaldır" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Kişisel e-posta kaldırıldı." })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Kişisel e-posta ekle" })).toBeEnabled();
  // The school address is the only one left: it is the primary and there is nothing to choose
  await expect(page.getByRole("listitem").filter({ hasText: "Birincil e-posta" })).toContainText(schoolEmail);
  await expect(page.getByRole("radio")).toHaveCount(0);

  expect(proofs).toEqual([{ password: sudoPassword }]);
  expect(mutations.map(({ method, path, body }) => [method, path, body])).toEqual([
    ["POST", "/api/account/email/change-request", { address: personalEmail }],
    ["POST", "/api/account/email/change-request", { address: personalEmail }],
    ["POST", "/api/account/email/confirm", { code: mailedCode }],
    ["POST", "/api/account/email/primary", { which: "personal" }],
    ["DELETE", "/api/account/email/personal", null],
  ]);
  for (const mutation of mutations) {
    expect(mutation.headers["x-csrf-token"]).toBe(csrfToken);
    expect(mutation.headers.origin).toBe(baseUrl);
  }
  // Neither the address nor the code ever travels in an address bar or leaves for Keycloak.
  for (const url of network.urls()) {
    expect(url).not.toContain(mailedCode);
    expect(decodeURIComponent(url)).not.toContain(personalEmail);
  }
  expect(await page.content()).not.toContain(csrfToken);
  expect(network.hosts().has(keycloakHost)).toBe(false);
  expect(errors).toEqual([]);
});

test("wrong, exhausted, vanished and rate-limited codes each say what happened", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-codes-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  await mockEmail(page, { ...verifiedSchoolOnly });
  await mockSudo(page);
  const sends: unknown[] = [];
  await page.route("**/api/account/email/change-request", async (route) => {
    sends.push(route.request().postDataJSON());
    if (sends.length === 3) {
      await route.fulfill({
        status: 429,
        headers: { "retry-after": "1800" },
        json: { error: "code_limit", detail: "Saatte en fazla üç kod gönderilir.", retryAfter: 1_800 },
      });
      return;
    }
    await route.fulfill({ status: 202, json: codeSent() });
  });
  const confirmations: string[] = [];
  const confirmAnswers = [
    { status: 400, json: { error: "invalid_code", detail: "Doğrulama kodu yanlış. 4 deneme hakkın kaldı.", attemptsLeft: 4 } },
    { status: 400, json: { error: "invalid_code", detail: "Doğrulama kodu yanlış ve deneme hakkın bitti. Yeni bir kod iste.", attemptsLeft: 0 } },
    { status: 404, json: { error: "no_pending_change", detail: "Bekleyen bir doğrulama kodu yok: süresi dolmuş ya da zaten kullanılmış olabilir. Yeni bir kod iste." } },
  ];
  await page.route("**/api/account/email/confirm", async (route) => {
    confirmations.push((route.request().postDataJSON() as { code: string }).code);
    await route.fulfill(confirmAnswers[confirmations.length - 1]!);
  });

  await gotoEmail(page);
  // A fresh proof is assumed here (the change request answers 202 at once); the challenge is covered above.
  await requestCode(page, personalEmail);
  const form = page.getByRole("form", { name: "Doğrulama kodunu gir" });
  const input = form.getByLabel("Doğrulama kodu");

  await input.fill("111111");
  await form.getByRole("button", { name: "Doğrula" }).click();
  await expect(form.getByRole("alert")).toHaveText("Kod yanlış. 4 deneme hakkın kaldı.");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toBeFocused();

  await input.fill("222222");
  await form.getByRole("button", { name: "Doğrula" }).click();
  await expect(form.getByRole("alert")).toContainText("Çok fazla yanlış deneme; yeni kod iste.");
  await expect(input).toBeDisabled();

  await form.getByRole("button", { name: "Yeni kod gönder" }).click();
  await expect(form.getByRole("status").filter({ hasText: "Yeni kod gönderildi; önceki kod geçersiz." })).toBeVisible();
  await expect(input).toBeEnabled();

  await input.fill("333333");
  await form.getByRole("button", { name: "Doğrula" }).click();
  await expect(form.getByRole("alert")).toContainText("Kod geçersiz; yeni kod iste.");
  await expect(input).toBeDisabled();

  await form.getByRole("button", { name: "Yeni kod gönder" }).click();
  // The vanished code stays announced next to the wait, so the person knows both what happened and when to retry.
  await expect(form.getByRole("alert").filter({ hasText: "en fazla üç kod" })).toHaveText(
    "Saatte en fazla üç kod gönderilir. Yeniden denemek için bekle: 30 dakika.",
  );
  await expect(form.getByRole("alert").filter({ hasText: "Kod geçersiz" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Yeni kod gönder" })).toBeDisabled();

  expect(confirmations).toEqual(["111111", "222222", "333333"]);
  expect(sends).toEqual([{ address: personalEmail }, { address: personalEmail }, { address: personalEmail }]);
  expect(errors).toEqual([]);
});

test("a reload between the mail and the code brings the code panel back without a new code", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-restore-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  const state: EmailState = { ...verifiedSchoolOnly };
  const waiting = await mockEmail(page, state);
  await mockSudo(page);
  const sends: unknown[] = [];
  await page.route("**/api/account/email/change-request", async (route) => {
    const { address } = route.request().postDataJSON() as { address: string };
    sends.push(address);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    waiting.current = { address, expiresAt, attemptsLeft: 5 };
    await route.fulfill({ status: 202, json: withSecondsLeft({ expiresAt }) });
  });
  const codes: string[] = [];
  await page.route("**/api/account/email/confirm", async (route) => {
    const { code } = route.request().postDataJSON() as { code: string };
    codes.push(code);
    if (code !== mailedCode) {
      waiting.current = waiting.current && { ...waiting.current, attemptsLeft: waiting.current.attemptsLeft - 1 };
      await route.fulfill({
        status: 400,
        json: { error: "invalid_code", detail: "Doğrulama kodu yanlış.", attemptsLeft: waiting.current?.attemptsLeft ?? 0 },
      });
      return;
    }
    state.personalEmail = waiting.current!.address;
    state.personalEmailVerified = true;
    waiting.current = null;
    await route.fulfill({ status: 204 });
  });

  await gotoEmail(page);
  await requestCode(page, personalEmail);
  const form = page.getByRole("form", { name: "Doğrulama kodunu gir" });
  await form.getByLabel("Doğrulama kodu").fill("000000");
  await form.getByRole("button", { name: "Doğrula" }).click();
  await expect(form.getByRole("alert")).toHaveText("Kod yanlış. 4 deneme hakkın kaldı.");

  // The phone switched to the mail app and the browser dropped the page.
  await gotoEmail(page);
  const restored = page.getByRole("form", { name: "Doğrulama kodunu gir" });
  await expect(restored).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Doğrulama kodunu gir" })).toContainText(`${personalEmail} adresine 6 haneli bir kod gönderdik.`);
  await expect(restored).toContainText("4 deneme hakkın kaldı.");
  await expect(restored.getByRole("timer")).toHaveText(/Kalan süre: (?:10:00|9:\d{2})/);
  await expect(restored.getByLabel("Doğrulama kodu")).toBeFocused();

  // "Vazgeç" is respected when the person returns to the tab; the code is offered instead.
  await restored.getByRole("button", { name: "Vazgeç" }).click();
  const offer = page.getByRole("button", { name: "Kodu gir" });
  await expect(offer).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("form", { name: "Doğrulama kodunu gir" })).toHaveCount(0);
  await offer.click();
  await expect(restored).toBeVisible();
  await restored.getByLabel("Doğrulama kodu").fill(mailedCode);
  await restored.getByRole("button", { name: "Doğrula" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${personalEmail} doğrulandı.` })).toBeVisible();

  // Nothing waits any more: the next load shows no code panel.
  await gotoEmail(page);
  await expect(page.getByRole("form", { name: "Doğrulama kodunu gir" })).toHaveCount(0);
  expect(sends).toEqual([personalEmail]);
  expect(codes).toEqual(["000000", mailedCode]);
  expect(errors).toEqual([]);
});

test("changing the personal address that is primary moves the primary to the new one", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-change-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  const newAddress = "ada.new@example.com";
  const state: EmailState = {
    email: personalEmail,
    emailVerified: true,
    primary: "personal",
    schoolEmail,
    verifiedYtu: true,
    personalEmail,
    personalEmailVerified: true,
  };
  const waiting = await mockEmail(page, state);
  await mockIdentity(page, state);
  const proofs = await mockSudo(page);
  let challenged = false;
  await page.route("**/api/account/email/change-request", async (route) => {
    if (!challenged) {
      challenged = true;
      await route.fulfill({ status: 428, json: sudoChallenge });
      return;
    }
    const { address } = route.request().postDataJSON() as { address: string };
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    waiting.current = { address, expiresAt, attemptsLeft: 5 };
    await route.fulfill({ status: 202, json: withSecondsLeft({ expiresAt }) });
  });
  await page.route("**/api/account/email/confirm", async (route) => {
    // The SPI moves the primary with a replaced personal address that was primary.
    const replacedPrimary = state.primary === "personal";
    state.personalEmail = waiting.current!.address;
    if (replacedPrimary) state.email = state.personalEmail;
    waiting.current = null;
    await route.fulfill({ status: 204 });
  });

  await gotoEmail(page);
  await openPersonal(page, "Değiştir");
  const form = page.getByRole("form", { name: "Kişisel e-postayı değiştir" });
  await expect(form).toContainText("Birincil adresin de değişir.");
  await form.getByLabel("Yeni e-posta adresi").fill(newAddress);
  await form.getByRole("button", { name: "Kod gönder" }).click();
  await completeSudoDialog(page);
  const code = page.getByRole("form", { name: "Doğrulama kodunu gir" });
  await expect(page.getByRole("dialog", { name: "Doğrulama kodunu gir" })).toContainText(`${personalEmail} adresinin yerine geçecek. Eski adresinle artık giriş yapamazsın.`);
  await code.getByLabel("Doğrulama kodu").fill(mailedCode);
  await code.getByRole("button", { name: "Doğrula" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${newAddress} doğrulandı.` })).toContainText(
    `${newAddress} doğrulandı. ${personalEmail} ile artık giriş yapamazsın.`,
  );
  await expect(page.getByText(newAddress, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Birincil e-posta" }).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();

  await openFromPersonalInfo(page, "/identity");
  await expect(page.getByRole("link", { name: "E-posta", exact: true })).toHaveAccessibleDescription(newAddress);
  expect(proofs).toEqual([{ password: sudoPassword }]);
  expect(errors).toEqual([]);
});

// A primary set before v2 that is neither the school nor a personal address.
test("a legacy primary is shown as not yet proven and becomes the personal e-mail with its own code, staying primary", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-legacy-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  const network = recordRequests(page);
  const legacyAddress = "ada.legacy@example.com";
  const state: EmailState = {
    email: legacyAddress,
    emailVerified: false,
    primary: "none",
    schoolEmail,
    verifiedYtu: true,
    personalEmail: null,
    personalEmailVerified: false,
  };
  const waiting = await mockEmail(page, state);
  await mockIdentity(page, state);
  const proofs = await mockSudo(page);
  const mutations: Mutation[] = [];
  await page.route("**/api/account/email/change-request", async (route) => {
    await recordMutation(route, mutations);
    if (mutations.filter(({ path }) => path.endsWith("/change-request")).length === 1) {
      await route.fulfill({ status: 428, json: sudoChallenge });
      return;
    }
    const { address } = route.request().postDataJSON() as { address: string };
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    waiting.current = { address, expiresAt, attemptsLeft: 5 };
    await route.fulfill({ status: 202, json: withSecondsLeft({ expiresAt }) });
  });
  await page.route("**/api/account/email/confirm", async (route) => {
    await recordMutation(route, mutations);
    const { code } = route.request().postDataJSON() as { code: string };
    if (code !== mailedCode || waiting.current === null) {
      await route.fulfill({ status: 400, json: { error: "invalid_code", detail: "Doğrulama kodu yanlış. 4 deneme hakkın kaldı.", attemptsLeft: 4 } });
      return;
    }
    // The SPI keeps a proven current primary primary and marks it verified.
    state.personalEmail = waiting.current.address;
    state.personalEmailVerified = true;
    state.primary = "personal";
    state.emailVerified = true;
    waiting.current = null;
    await route.fulfill({ status: 204 });
  });

  await gotoEmail(page);
  const legacyRow = page.getByRole("button", { name: "Birincil e-posta", exact: true });
  await expect(legacyRow).toHaveAccessibleDescription(`${legacyAddress} Kodla doğrulanmadı`);
  await expect(page.getByRole("button", { name: "Kişisel e-posta ekle" })).toHaveCount(0);
  await expect(page.getByText(/Aşağıdan okul ya da kişisel adresini seç/)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Birincil e-posta" })).toContainText(
    `Birincil adresin ${legacyAddress}, doğrulanmadı.`,
  );

  await legacyRow.click();
  const start = page.getByRole("dialog", { name: "Birincil adresini doğrula" });
  await expect(start).toContainText(legacyAddress);
  await start.getByRole("button", { name: "Kod gönder" }).click();
  await completeSudoDialog(page);
  const code = page.getByRole("dialog", { name: "Doğrulama kodunu gir" });
  await expect(code).toContainText(`${legacyAddress} adresine 6 haneli bir kod gönderdik.`);
  await expect(code).toContainText("Birincil adresin olarak kalır.");
  await code.getByRole("textbox", { name: "Doğrulama kodu" }).fill(mailedCode);
  await code.getByRole("button", { name: "Doğrula" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${legacyAddress} doğrulandı.` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Kişisel e-posta", exact: true })).toHaveAccessibleDescription(legacyAddress);
  await expect(page.getByText(/Kodla doğrulanmadı/)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Birincil e-posta" }).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();

  await openFromPersonalInfo(page, "/identity");
  await expect(page.getByRole("link", { name: "E-posta", exact: true })).toHaveAccessibleDescription(legacyAddress);

  expect(proofs).toEqual([{ password: sudoPassword }]);
  expect(mutations.map(({ method, path, body }) => [method, path, body])).toEqual([
    ["POST", "/api/account/email/change-request", { address: legacyAddress }],
    ["POST", "/api/account/email/change-request", { address: legacyAddress }],
    ["POST", "/api/account/email/confirm", { code: mailedCode }],
  ]);
  for (const url of network.urls()) {
    expect(url).not.toContain(mailedCode);
    expect(decodeURIComponent(url)).not.toContain(legacyAddress);
  }
  expect(network.hosts().has(keycloakHost)).toBe(false);
  expect(errors).toEqual([]);
});

test("the ten-minute countdown closes the code input when it runs out", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-expiry-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  await mockEmail(page, { ...verifiedSchoolOnly });
  await mockSudo(page);
  await page.route("**/api/account/email/change-request", (route) => route.fulfill({
    status: 202,
    json: codeSent(),
  }));
  const confirmations: unknown[] = [];
  await page.route("**/api/account/email/confirm", async (route) => {
    confirmations.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.clock.install();

  await gotoEmail(page);
  await requestCode(page, personalEmail);
  const form = page.getByRole("form", { name: "Doğrulama kodunu gir" });
  await expect(form.getByRole("timer")).toBeVisible();
  await page.clock.fastForward("04:00");
  await expect(form.getByRole("timer")).toHaveText(/Kalan süre: [56]:\d{2}/);
  await page.clock.fastForward("06:05");
  await expect(form.getByRole("alert")).toContainText("Kodun süresi doldu; yeni kod iste.");
  await expect(form.getByLabel("Doğrulama kodu")).toBeDisabled();
  await expect(form.getByRole("button", { name: "Doğrula" })).toBeDisabled();
  await expect(form.getByRole("button", { name: "Yeni kod gönder" })).toBeEnabled();
  expect(confirmations).toEqual([]);
  expect(errors).toEqual([]);
});

test("an unlinked school address cannot become primary and a primary personal address without a fallback is not offered for removal", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only assertion");
  await installAuthenticatedSession(context, `email-refusals-${testInfo.retry}`);
  const errors = failOnPageErrors(page);
  const network = recordRequests(page);
  await mockEmail(page, {
    email: personalEmail,
    emailVerified: true,
    primary: "personal",
    schoolEmail,
    verifiedYtu: false,
    personalEmail,
    personalEmailVerified: true,
  });
  await mockSudo(page);

  await gotoEmail(page);
  await expect(page.getByText("YTÜ hesabın bağlı değil; birincil adres yapılamaz.")).toBeVisible();
  await expect(page.getByRole("link", { name: "YTÜ hesabını bağla" })).toHaveAttribute("href", "/identity");
  const group = page.getByRole("group", { name: "Birincil e-posta" });
  const schoolOption = group.getByRole("radio", { name: /Okul e-postası/ });
  await expect(schoolOption).toBeDisabled();
  await expect(group).toContainText("YTÜ hesabın bağlı değil.");
  // Nothing else was chosen, so there is nothing to save
  await expect(page.getByRole("button", { name: "Kaydet", exact: true })).toHaveCount(0);

  // Decided before Sudo mode: nothing could take over, so removal is not offered at all.
  await page.getByRole("button", { name: "Kişisel e-posta", exact: true }).click();
  const personal = page.getByRole("dialog", { name: "Kişisel e-posta", exact: true });
  await expect(personal).toContainText("doğrulanmış okul e-postan yok");
  await expect(personal.getByRole("button", { name: "Kaldır" })).toHaveCount(0);
  await expect(personal.getByRole("link", { name: "YTÜ hesabını bağla" })).toHaveAttribute("href", "/identity");
  await expect(personal.getByRole("button", { name: "Değiştir" })).toBeEnabled();
  expect(network.urls().some((url) => url.includes("/api/account/email/personal"))).toBe(false);
  expect(network.urls().some((url) => url.includes("/api/account/sudo/"))).toBe(false);
  expect(errors).toEqual([]);
});

// One test per width: each width walks every state of the page through three
// page loads and six axe passes, and `next dev` serves each load the whole
// client graph, so both widths in one test ran past the 30-second test
// timeout on a CI runner.
for (const viewport of [{ width: 1280, height: 900 }, { width: 320, height: 720 }]) {
  test(`the e-mail page with its forms and dialog passes axe and fits a ${viewport.width}px ${viewport.width === 320 ? "WebView" : "window"}`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one accessibility pass of every state is sufficient");
    const { defaultBrowserType: _browserType, ...pixel } = devices["Pixel 7"];
    void _browserType;
    const context = await browser.newContext({
      ...(viewport.width === 320 ? pixel : {}),
      viewport,
      baseURL: baseUrl,
      ignoreHTTPSErrors: true,
    });
    try {
      await installAuthenticatedSession(context, `email-axe-${viewport.width}-${testInfo.retry}`);
      const page = settled(await context.newPage());
      const errors = failOnPageErrors(page);
      const state: EmailState = {
        email: personalEmail,
        emailVerified: true,
        primary: "personal",
        schoolEmail: "ada.lovelace.with.a.rather.long.local.part@std.yildiz.edu.tr",
        verifiedYtu: false,
        personalEmail,
        personalEmailVerified: true,
      };
      await mockEmail(page, state);
      await mockSudo(page);
      await page.route("**/api/account/email/change-request", (route) => route.fulfill({
        status: 202,
        json: codeSent(),
      }));
      await gotoEmail(page);

      const analyze = async (label: string) => {
        const overflow = await page.evaluate(() => ({
          body: document.body.scrollWidth - document.body.clientWidth,
          document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }));
        expect(overflow.body, `${label}: body must not overflow horizontally`).toBeLessThanOrEqual(1);
        expect(overflow.document, `${label}: document must not overflow horizontally`).toBeLessThanOrEqual(1);
        const accessibility = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(accessibility.violations, `${label}: ${JSON.stringify(accessibility.violations, null, 2)}`).toEqual([]);
      };

      await analyze("read view");

      // Linked to YTÜ, the school address can take over and removal is offered.
      state.verifiedYtu = true;
      await gotoEmail(page);
      await page.getByRole("button", { name: "Kişisel e-posta", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Kişisel e-posta", exact: true })).toBeVisible();
      await analyze("personal address dialog");
      await page.getByRole("dialog", { name: "Kişisel e-posta", exact: true }).getByRole("button", { name: "Kaldır" }).click();
      const dialog = page.getByRole("dialog", { name: "Kişisel e-posta kaldırılsın mı?" });
      await expect(dialog).toBeVisible();
      await analyze("remove dialog");
      await escapeFrom(dialog);
      await expect(dialog).toBeHidden();

      // Without a personal address, the primary left from before v2 is offered for its code.
      state.personalEmail = null;
      state.personalEmailVerified = false;
      state.primary = "none";
      await gotoEmail(page);
      await expect(page.getByText(/^Kodla doğrulanmadı/)).toBeVisible();
      await analyze("legacy primary");
      await page.getByRole("button", { name: "Birincil e-posta", exact: true }).click();
      const prove = page.getByRole("form", { name: "Birincil adresini doğrula" });
      await expect(prove).toBeVisible();
      await analyze("legacy primary proof");
      await prove.getByRole("button", { name: "Vazgeç" }).click();

      // The add form and the code panel.
      await page.getByRole("button", { name: "Başka bir adres ekle" }).click();
      await expect(page.getByRole("form", { name: "Kişisel e-posta ekle" })).toBeVisible();
      await analyze("add form");
      const longAddress = `${"a".repeat(64)}@example.com`;
      await page.getByRole("form", { name: "Kişisel e-posta ekle" }).getByLabel("E-posta adresi").fill(longAddress);
      await page.getByRole("form", { name: "Kişisel e-posta ekle" }).getByRole("button", { name: "Kod gönder" }).click();
      await expect(page.getByRole("form", { name: "Doğrulama kodunu gir" })).toBeVisible();
      // The dialog clips overflow, so the document alone cannot tell whether the address fits.
      const recipient = page.getByRole("dialog").getByText(longAddress);
      expect(await recipient.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await analyze("code panel");

      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

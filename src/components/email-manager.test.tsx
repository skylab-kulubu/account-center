import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailManager, parseEmailPayload } from "@/components/email-manager";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
const sudo = vi.hoisted(() => ({
  ensureSudo: vi.fn<(options?: { challenged?: boolean }) => Promise<boolean>>(),
  invalidateSudo: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => "/email",
}));

vi.mock("@/components/sudo-provider", () => ({
  useSudo: () => ({ ensureSudo: sudo.ensureSudo, invalidateSudo: sudo.invalidateSudo, sudoExpiresAt: null }),
}));

const csrfToken = "session-bound-csrf";

function payload(overrides: Record<string, unknown> = {}) {
  return {
    email: "ada@std.yildiz.edu.tr",
    emailVerified: true,
    primary: "school",
    schoolEmail: "ada@std.yildiz.edu.tr",
    verifiedYtu: true,
    personalEmail: null,
    personalEmailVerified: false,
    clubEmail: null,
    csrfToken,
    ...overrides,
  };
}

const withPersonal = { personalEmail: "ada@example.com", personalEmailVerified: true };

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

type Endpoint = "email" | "pending" | "change" | "confirm" | "primary" | "personal";
type Answer = { status?: number; body?: unknown };
type Recorded = { endpoint: Endpoint; url: string; init: RequestInit; body: unknown };

const endpoints: Record<string, Endpoint> = {
  "/api/account/email": "email",
  "/api/account/email/pending": "pending",
  "/api/account/email/change-request": "change",
  "/api/account/email/confirm": "confirm",
  "/api/account/email/primary": "primary",
  "/api/account/email/personal": "personal",
};

/**
 * Answers the page's calls by route instead of by order: each route has a
 * queue whose last answer repeats. An answer may be a function, evaluated
 * when the request arrives (deadlines are minted then, like the SPI does).
 * Nothing waits for a code unless a test says so.
 */
function mockApi(answers: Partial<Record<Endpoint, Array<Answer | (() => Answer)>>>) {
  const queues: Partial<Record<Endpoint, Array<Answer | (() => Answer)>>> = {
    pending: [{ body: { pending: null } }],
    ...answers,
  };
  const calls: Recorded[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const endpoint = endpoints[url];
    const queue = endpoint ? queues[endpoint] : undefined;
    if (!endpoint || !queue || queue.length === 0) throw new Error(`unexpected request ${url}`);
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    const answer = typeof next === "function" ? next() : next;
    calls.push({ endpoint, url, init: init ?? {}, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
    if (answer.status === 204) return new Response(null, { status: 204 });
    return json(answer.body, answer.status ?? 200);
  });
  return { spy, calls, of: (endpoint: Endpoint) => calls.filter((call) => call.endpoint === endpoint) };
}

const challenge = { status: 428, body: { error: "sudo_required", reason: "missing", methods: ["password"], fallback: null } };
const done = { status: 204 };
/**
 * The BFF counts `secondsLeft` on its own clock; `expiresAt` is display-only,
 * so these deadlines deliberately disagree with the test's clock.
 */
const codeSent = { status: 202, body: { expiresAt: "2026-09-23T00:10:00.000Z", secondsLeft: 600 } };
const waiting = (address: string, attemptsLeft: number, secondsLeft = 360, expiresAt = "2026-09-23T00:06:00.000Z") => ({
  body: { pending: { address, expiresAt, attemptsLeft, secondsLeft } },
});
const codeLimit = {
  status: 429,
  body: { error: "code_limit", detail: "Şu anda yeni doğrulama kodu istenemiyor: bir saatte en fazla üç kod gönderilir, kısa sürede yapılan hesap değişikliklerinin de bir sınırı var.", retryAfter: 1_800 },
};

async function findNotice(text: string | RegExp) {
  const detail = await screen.findByText(text);
  return detail.closest<HTMLElement>("[role='status']")!;
}

async function sendCode(address: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Kişisel e-posta ekle" }));
  const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
  fireEvent.change(within(form).getByLabelText("E-posta adresi"), { target: { value: address } });
  fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
  return form;
}

async function codeForm() {
  return screen.findByRole("form", { name: "Doğrulama kodunu gir" });
}

function enterCode(form: HTMLElement, code: string) {
  fireEvent.change(within(form).getByLabelText("Doğrulama kodu"), { target: { value: code } });
  fireEvent.click(within(form).getByRole("button", { name: "Doğrula" }));
}

beforeEach(() => {
  sudo.ensureSudo.mockReset();
  sudo.ensureSudo.mockResolvedValue(true);
  sudo.invalidateSudo.mockReset();
  navigation.replace.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("parseEmailPayload", () => {
  it("accepts the BFF payload and refuses anything outside it", () => {
    expect(parseEmailPayload(payload(withPersonal))).toEqual({ ...payload(withPersonal), primaryEmailNudge: null, undeliverable: [] });
    expect(parseEmailPayload(payload({ primaryEmailNudge: "add-personal" }))).toEqual(payload({ primaryEmailNudge: "add-personal", undeliverable: [] }));
    // A nudge this page does not know (a newer BFF) is no nudge, never a broken page.
    expect(parseEmailPayload(payload({ primaryEmailNudge: "something-new" }))).toEqual({ ...payload(), primaryEmailNudge: null, undeliverable: [] });
    // Delivery kinds it does not know (a newer BFF) are dropped; a malformed member is no warning.
    expect(parseEmailPayload(payload({ undeliverable: ["personal", "work"] }))?.undeliverable).toEqual(["personal"]);
    expect(parseEmailPayload(payload({ undeliverable: "personal" }))?.undeliverable).toEqual([]);
    expect(parseEmailPayload(payload({ primary: "work" }))).toBeNull();
    expect(parseEmailPayload(payload({ personalEmail: 42 }))).toBeNull();
    expect(parseEmailPayload(payload({ verifiedYtu: "yes" }))).toBeNull();
    expect(parseEmailPayload(payload({ csrfToken: "" }))).toBeNull();
    expect(parseEmailPayload(payload({ clubEmail: "ada.lovelace@yildizskylab.com" }))?.clubEmail).toBe("ada.lovelace@yildizskylab.com");
    // An older BFF without the member: no Club e-mail, never a broken page.
    const older = Object.fromEntries(Object.entries(payload()).filter(([key]) => key !== "clubEmail"));
    expect(parseEmailPayload(older)?.clubEmail).toBeNull();
    expect(parseEmailPayload(payload({ clubEmail: 42 }))).toBeNull();
    expect(parseEmailPayload(payload({ clubEmail: "" }))).toBeNull();
    expect(parseEmailPayload(null)).toBeNull();
  });
});

describe("EmailManager", () => {
  it("shows the verified school address, the personal address and the primary choice with the club-mail rule", async () => {
    const api = mockApi({ email: [{ body: payload(withPersonal) }] });
    const { container } = render(<EmailManager />);

    expect(await screen.findByRole("heading", { level: 2, name: "Okul e-postası" })).toBeInTheDocument();
    const school = screen.getByText("ada@std.yildiz.edu.tr", { selector: "strong" }).closest<HTMLElement>(".settings-row")!;
    expect(within(school).getByText("Doğrulandı")).toBeInTheDocument();
    expect(within(school).queryByRole("button")).not.toBeInTheDocument();

    expect(screen.getByRole("heading", { level: 2, name: "Kişisel e-posta" })).toBeInTheDocument();
    const personal = screen.getByText("ada@example.com", { selector: "strong" }).closest<HTMLElement>(".settings-row")!;
    expect(within(personal).getByText("Doğrulandı")).toBeInTheDocument();
    expect(within(personal).getByRole("button", { name: "ada@example.com — Değiştir" })).toBeEnabled();
    expect(within(personal).getByRole("button", { name: "ada@example.com — Kaldır" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Kişisel e-posta ekle" })).not.toBeInTheDocument();

    const primary = screen.getByRole("group", { name: "Birincil e-posta" });
    expect(within(primary).getByRole("radio", { name: /Okul e-postası/ })).toBeChecked();
    expect(within(primary).getByRole("radio", { name: /Kişisel e-posta/ })).not.toBeChecked();
    expect(within(primary).getByRole("radio", { name: /Kişisel e-posta/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Birincil adresi kaydet" })).toBeDisabled();

    expect(api.spy).toHaveBeenCalledWith("/api/account/email", { cache: "no-store", credentials: "same-origin" });
    await waitFor(() => expect(api.spy).toHaveBeenCalledWith("/api/account/email/pending", { cache: "no-store", credentials: "same-origin" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(container.innerHTML).not.toContain(csrfToken);
  });

  it("offers only the addresses that exist and sends an unlinked school address to the YTÜ link", async () => {
    mockApi({ email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal", verifiedYtu: false }) }] });
    render(<EmailManager />);

    const school = (await screen.findByText("ada@std.yildiz.edu.tr", { selector: "strong" })).closest<HTMLElement>(".settings-row")!;
    expect(within(school).queryByText("Doğrulandı")).not.toBeInTheDocument();
    expect(within(school).getByRole("link", { name: "YTÜ hesabını bağla" })).toHaveAttribute("href", "/identity");

    const primary = screen.getByRole("group", { name: "Birincil e-posta" });
    const schoolOption = within(primary).getByRole("radio", { name: /Okul e-postası/ });
    expect(schoolOption).toBeDisabled();
    expect(schoolOption).toHaveAccessibleDescription(/YTÜ hesabın bağlanmadan birincil adres yapılamaz/);
    expect(within(primary).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
    expect(within(primary).getByRole("link", { name: "YTÜ hesabını bağla" })).toHaveAttribute("href", "/identity");
    cleanup();
    vi.restoreAllMocks();

    mockApi({ email: [{ body: payload({ personalEmail: null }) }] });
    render(<EmailManager />);
    const onlySchool = await screen.findByRole("group", { name: "Birincil e-posta" });
    expect(within(onlySchool).getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByText("Henüz kişisel e-posta eklemedin.")).toBeInTheDocument();
    cleanup();
    vi.restoreAllMocks();

    mockApi({ email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal", schoolEmail: null, verifiedYtu: false }) }] });
    render(<EmailManager />);
    const onlyPersonal = await screen.findByRole("group", { name: "Birincil e-posta" });
    expect(within(onlyPersonal).getAllByRole("radio")).toHaveLength(1);
    expect(within(onlyPersonal).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
    expect(screen.getByText("Kayıtlı değil")).toBeInTheDocument();
  });

  it("shows the Club e-mail read-only, never as a primary choice, and no card without one", async () => {
    mockApi({ email: [{ body: payload({ ...withPersonal, clubEmail: "ada.lovelace@yildizskylab.com" }) }] });
    render(<EmailManager />);
    expect(await screen.findByRole("heading", { level: 2, name: "Kulüp e-postası" })).toBeInTheDocument();
    const club = screen.getByText("ada.lovelace@yildizskylab.com", { selector: "strong" }).closest<HTMLElement>(".settings-row")!;
    expect(club).toHaveTextContent("Giriş için kullanılabilir; değiştirilemez.");
    expect(within(club).queryByRole("button")).not.toBeInTheDocument();
    expect(within(club).queryByRole("link")).not.toBeInTheDocument();
    const primary = screen.getByRole("group", { name: "Birincil e-posta" });
    expect(within(primary).getAllByRole("radio")).toHaveLength(2);
    expect(within(primary).queryByText(/yildizskylab\.com/)).not.toBeInTheDocument();
    cleanup();
    vi.restoreAllMocks();

    mockApi({ email: [{ body: payload(withPersonal) }] });
    render(<EmailManager />);
    await screen.findByRole("heading", { level: 2, name: "Kişisel e-posta" });
    expect(screen.queryByRole("heading", { level: 2, name: "Kulüp e-postası" })).not.toBeInTheDocument();
    expect(screen.queryByText("Giriş için kullanılabilir; değiştirilemez.")).not.toBeInTheDocument();
  });

  it("never shows the school badge without a school address", async () => {
    mockApi({ email: [{ body: payload({ schoolEmail: null, verifiedYtu: true }) }] });
    render(<EmailManager />);
    const school = (await screen.findByText("Kayıtlı değil", { selector: "strong" })).closest<HTMLElement>(".settings-row")!;
    expect(within(school).queryByText("Doğrulandı")).not.toBeInTheDocument();
    expect(within(school).queryByRole("link")).not.toBeInTheDocument();
    expect(school).toHaveTextContent("YTÜ hesabın bağlı ama okul e-postan henüz gelmedi; bir sonraki YTÜ girişinde gelir.");
  });

  it("redirects to the login on 401 and shows a retryable card when the addresses cannot be read", async () => {
    const api = mockApi({
      email: [
        { status: 503, body: { error: "unavailable", detail: "Kimlik hizmetine şu anda ulaşılamıyor." } },
        { body: { email: 42 } },
        { status: 401, body: { error: "authentication_required" } },
      ],
    });
    render(<EmailManager />);
    expect(await screen.findByRole("alert")).toHaveTextContent("E-posta adreslerin yüklenemedi");
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("E-posta adresleri: beklenmeyen yanıt");
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?returnTo=%2Femail"));
    expect(api.of("email")).toHaveLength(3);
    expect(api.of("pending")).toHaveLength(0);
  });

  describe("adding a personal address", () => {
    it("sends the code behind Sudo mode, then confirms the typed code with the session only", async () => {
      const api = mockApi({
        email: [{ body: payload() }, { body: payload(withPersonal) }],
        change: [challenge, codeSent],
        confirm: [done],
      });
      render(<EmailManager />);
      await sendCode("  New.Address@Example.com ");

      const form = await codeForm();
      expect(within(form).getByText(/new\.address@example\.com adresine 6 haneli bir kod gönderdik/)).toBeInTheDocument();
      expect(within(form).getByRole("timer")).toHaveTextContent(/Kalan süre: (?:10:00|9:\d{2})$/);
      expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
      const sent = api.of("change")[1]!;
      expect(sent.init).toMatchObject({
        method: "POST",
        headers: { "x-csrf-token": csrfToken, "content-type": "application/json" },
      });
      expect(sent.body).toEqual({ address: "new.address@example.com" });

      const input = within(form).getByLabelText("Doğrulama kodu");
      expect(input).toHaveAttribute("autocomplete", "one-time-code");
      expect(input).toHaveAttribute("inputmode", "numeric");
      enterCode(form, "123 456");

      const notice = await findNotice("new.address@example.com doğrulandı.");
      await waitFor(() => expect(notice).toHaveFocus());
      const confirmed = api.of("confirm")[0]!;
      expect(confirmed.init).toMatchObject({ method: "POST", headers: { "x-csrf-token": csrfToken } });
      expect(confirmed.body).toEqual({ code: "123456" });
      expect(sudo.ensureSudo).toHaveBeenCalledTimes(1);
      expect(await screen.findByText("ada@example.com", { selector: "strong" })).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
    });

    it("refuses a malformed address or one already on the account before any request", async () => {
      const api = mockApi({ email: [{ body: payload() }] });
      render(<EmailManager />);
      const form = await sendCode("not-an-address");
      expect(await within(form).findByRole("alert")).toHaveTextContent("Geçerli bir e-posta adresi gir.");
      const input = within(form).getByLabelText("E-posta adresi");
      expect(input).toHaveAttribute("aria-invalid", "true");
      await waitFor(() => expect(input).toHaveFocus());

      fireEvent.change(input, { target: { value: "ADA@std.yildiz.edu.tr" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Bu adres zaten hesabında kayıtlı.");
      expect(api.of("change")).toHaveLength(0);
    });

    it("refuses a YTÜ address as the personal e-mail before any request", async () => {
      const api = mockApi({ email: [{ body: payload() }] });
      render(<EmailManager />);
      for (const address of ["ada.lovelace@std.yildiz.edu.tr", "Ada@YILDIZ.edu.tr"]) {
        const form = await sendCode(address);
        expect(await within(form).findByRole("alert")).toHaveTextContent("Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.");
        expect(within(form).getByLabelText("E-posta adresi")).toHaveAttribute("aria-invalid", "true");
      }
      expect(api.of("change")).toHaveLength(0);
      expect(sudo.ensureSudo).not.toHaveBeenCalled();
    });

    it("refuses a club address as the personal e-mail before any request", async () => {
      const api = mockApi({ email: [{ body: payload() }] });
      render(<EmailManager />);
      for (const address of ["ada.lovelace@yildizskylab.com", "Ada@Mail.YildizSkyLab.com"]) {
        const form = await sendCode(address);
        expect(await within(form).findByRole("alert")).toHaveTextContent("Kulüp adresleri kişisel e-posta olamaz.");
        expect(within(form).getByLabelText("E-posta adresi")).toHaveAttribute("aria-invalid", "true");
      }
      expect(api.of("change")).toHaveLength(0);
      expect(sudo.ensureSudo).not.toHaveBeenCalled();
    });

    it("puts the SPI's club-domain refusal on the address field", async () => {
      mockApi({
        email: [{ body: payload() }],
        change: [{ status: 400, body: { error: "email_club_domain", detail: "Kulüp adresleri kişisel e-posta olamaz.", field: "address" } }],
      });
      render(<EmailManager />);
      const form = await sendCode("ada@example.com");
      expect(await within(form).findByText("Kulüp adresleri kişisel e-posta olamaz.")).toBeInTheDocument();
      expect(within(form).getByLabelText("E-posta adresi")).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
    });

    it("puts the SPI's school-domain refusal on the address field", async () => {
      mockApi({
        email: [{ body: payload() }],
        change: [{ status: 400, body: { error: "email_school_domain", detail: "Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.", field: "address" } }],
      });
      render(<EmailManager />);
      const form = await sendCode("ada@example.com");
      expect(await within(form).findByText("Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.")).toBeInTheDocument();
      expect(within(form).getByLabelText("E-posta adresi")).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
    });

    it("puts a taken address on the field and explains a mail that could not be sent", async () => {
      mockApi({
        email: [{ body: payload() }],
        change: [
          { status: 409, body: { error: "email_taken", detail: "Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.", field: "address" } },
          { status: 503, body: { error: "email_not_sent", detail: "Doğrulama e-postası gönderilemedi. Lütfen daha sonra tekrar dene." } },
        ],
      });
      render(<EmailManager />);
      const form = await sendCode("taken@example.com");
      expect(await within(form).findByText("Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.")).toBeInTheDocument();
      expect(within(form).getByLabelText("E-posta adresi")).toHaveAttribute("aria-invalid", "true");

      fireEvent.change(within(form).getByLabelText("E-posta adresi"), { target: { value: "free@example.com" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Doğrulama e-postası gönderilemedi.");
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
    });

    it("tells a wrong code, an exhausted code and a vanished change apart", async () => {
      const api = mockApi({
        email: [{ body: payload() }],
        change: [codeSent, codeSent],
        confirm: [
          { status: 400, body: { error: "invalid_code", detail: "Doğrulama kodu yanlış. 3 deneme hakkın kaldı.", attemptsLeft: 3 } },
          { status: 400, body: { error: "invalid_code", detail: "Doğrulama kodu yanlış ve deneme hakkın bitti. Yeni bir kod iste.", attemptsLeft: 0 } },
          { status: 404, body: { error: "no_pending_change", detail: "Bekleyen bir doğrulama kodu yok." } },
        ],
      });
      render(<EmailManager />);
      await sendCode("new@example.com");
      const form = await codeForm();
      const input = within(form).getByLabelText("Doğrulama kodu");

      enterCode(form, "000000");
      expect(await within(form).findByRole("alert")).toHaveTextContent("Kod yanlış. 3 deneme hakkın kaldı.");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toBeEnabled();
      expect(input).toHaveValue("");

      enterCode(form, "111111");
      expect(await within(form).findByText(
        "Kodu çok kez yanlış girdin; bu kod artık geçersiz. Yeni kod iste.",
      )).toBeInTheDocument();
      expect(input).toBeDisabled();
      expect(within(form).getByRole("button", { name: "Doğrula" })).toBeDisabled();

      fireEvent.click(within(form).getByRole("button", { name: "Yeni kod gönder" }));
      await waitFor(() => expect(input).toBeEnabled());
      expect(await within(form).findByText("Yeni bir kod gönderdik. Önceki kod artık geçersiz.")).toBeInTheDocument();
      expect(api.of("change")[1]!.body).toEqual({ address: "new@example.com" });

      enterCode(form, "222222");
      expect(await within(form).findByText(
        "Bu kodun süresi dolmuş ya da kod artık geçerli değil. Yeni kod iste.",
      )).toBeInTheDocument();
      expect(input).toBeDisabled();
    });

    it("counts the server's seconds down on a monotonic clock and stops accepting the code when they run out", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const api = mockApi({ email: [{ body: payload() }], change: [codeSent] });
      render(<EmailManager />);
      await sendCode("new@example.com");
      const form = await codeForm();
      const timer = within(form).getByRole("timer");
      expect(timer).toHaveTextContent(/Kalan süre: (?:10:00|9:\d{2})$/);
      // Let the countdown's effect start its interval before the clock jumps.
      await act(async () => {});
      // The browser's wall clock jumping an hour ahead changes nothing.
      vi.setSystemTime(Date.now() + 60 * 60_000);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(timer).toHaveTextContent(/Kalan süre: 9:\d{2}$/);
      expect(within(form).getByLabelText("Doğrulama kodu")).toBeEnabled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4 * 60_000);
      });
      await waitFor(() => expect(timer).toHaveTextContent(/Kalan süre: [56]:\d{2}$/));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60_000 + 5_000);
      });
      expect(await within(form).findByText("Kodun süresi doldu. Yeni kod iste.")).toBeInTheDocument();
      expect(within(form).getByLabelText("Doğrulama kodu")).toBeDisabled();
      expect(within(form).getByRole("button", { name: "Doğrula" })).toBeDisabled();
      expect(within(form).getByRole("button", { name: "Yeni kod gönder" })).toBeEnabled();
      expect(api.of("confirm")).toHaveLength(0);
    });

    it("says why no code can be sent now and when to ask again, and keeps the generic wait for too many tries", async () => {
      mockApi({
        email: [{ body: payload() }],
        change: [codeSent, codeLimit],
        confirm: [{ status: 429, body: { error: "rate_limited", detail: "Çok fazla deneme yaptın. Biraz sonra yeniden dene.", retryAfter: 120 } }],
      });
      render(<EmailManager />);
      await sendCode("new@example.com");
      const form = await codeForm();
      enterCode(form, "123456");
      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Çok fazla deneme yaptın. Biraz sonra yeniden dene. Yeniden denemek için bekle: 2 dakika.",
      );
      expect(within(form).getByRole("button", { name: "Doğrula" })).toBeDisabled();

      fireEvent.click(within(form).getByRole("button", { name: "Yeni kod gönder" }));
      expect(await within(form).findByText(
        "Şu anda yeni doğrulama kodu istenemiyor: bir saatte en fazla üç kod gönderilir, kısa sürede yapılan hesap değişikliklerinin de bir sınırı var. Yeniden denemek için bekle: 30 dakika.",
      )).toBeInTheDocument();
      expect(within(form).getByRole("button", { name: "Yeni kod gönder" })).toBeDisabled();
    });

    it("says why no code can be sent on the first request too", async () => {
      mockApi({ email: [{ body: payload() }], change: [codeLimit] });
      render(<EmailManager />);
      const form = await sendCode("new@example.com");
      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Şu anda yeni doğrulama kodu istenemiyor: bir saatte en fazla üç kod gönderilir, kısa sürede yapılan hesap değişikliklerinin de bir sınırı var. Yeniden denemek için bekle: 30 dakika.",
      );
      expect(within(form).getByRole("button", { name: "Kod gönder" })).toBeDisabled();
    });

    it("goes back to the address when it was taken while the code was on its way, and never mails it again", async () => {
      const api = mockApi({
        email: [{ body: payload() }],
        change: [codeSent],
        confirm: [{ status: 409, body: { error: "email_taken", detail: "Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.", field: "address" } }],
      });
      render(<EmailManager />);
      await sendCode("taken@example.com");
      enterCode(await codeForm(), "123456");

      const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Yeni kod gönder" })).not.toBeInTheDocument();
      const input = within(form).getByLabelText("E-posta adresi");
      expect(input).toHaveValue("taken@example.com");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(within(form).getByRole("alert")).toHaveTextContent("Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.");
      await waitFor(() => expect(input).toHaveFocus());

      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Bu e-posta adresi başka bir hesapta kayıtlı.");
      fireEvent.change(input, { target: { value: " TAKEN@example.com" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Bu e-posta adresi başka bir hesapta kayıtlı.");
      expect(api.of("change")).toHaveLength(1);

      fireEvent.change(input, { target: { value: "free@example.com" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      await codeForm();
      expect(api.of("change").map(({ body }) => body)).toEqual([{ address: "taken@example.com" }, { address: "free@example.com" }]);
    });

    it("goes back to the address when the SPI refuses a YTÜ address at confirm (a code requested before the rule)", async () => {
      const api = mockApi({
        email: [{ body: payload() }],
        pending: [waiting("ada.lovelace@yildiz.edu.tr", 4)],
        confirm: [{ status: 400, body: { error: "email_school_domain", detail: "Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.", field: "address" } }],
      });
      render(<EmailManager />);
      enterCode(await codeForm(), "123456");

      const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
      const input = within(form).getByLabelText("E-posta adresi");
      expect(input).toHaveValue("ada.lovelace@yildiz.edu.tr");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(within(form).getByRole("alert")).toHaveTextContent("Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.");
      await waitFor(() => expect(input).toHaveFocus());

      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Okul adresi mezun olunca kapanabilir;");
      expect(api.of("change")).toHaveLength(0);
    });

    it("goes back to the address when the SPI refuses a club address at confirm", async () => {
      const api = mockApi({
        email: [{ body: payload() }],
        pending: [waiting("ada@yildizskylab.com", 4)],
        confirm: [{ status: 400, body: { error: "email_club_domain", detail: "Kulüp adresleri kişisel e-posta olamaz.", field: "address" } }],
      });
      render(<EmailManager />);
      enterCode(await codeForm(), "123456");

      const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
      const input = within(form).getByLabelText("E-posta adresi");
      expect(input).toHaveValue("ada@yildizskylab.com");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(within(form).getByRole("alert")).toHaveTextContent("Kulüp adresleri kişisel e-posta olamaz.");
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Kulüp adresleri kişisel e-posta olamaz.");
      expect(api.of("change")).toHaveLength(0);
    });

    it("leaves the account untouched when Sudo mode is dismissed", async () => {
      sudo.ensureSudo.mockResolvedValue(false);
      const api = mockApi({ email: [{ body: payload() }], change: [challenge] });
      render(<EmailManager />);
      const form = await sendCode("new@example.com");
      expect(await within(form).findByRole("alert")).toHaveTextContent("Kimliğini doğrulamadığın için değişiklik yapılmadı.");
      expect(api.of("change")).toHaveLength(1);
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
    });
  });

  describe("a change still waiting for its code", () => {
    it("brings the code panel back on load with the deadline and the tries left, without mailing a new code", async () => {
      const api = mockApi({
        email: [{ body: payload() }, { body: payload({ personalEmail: "new@example.com", personalEmailVerified: true }) }],
        pending: [waiting("new@example.com", 3)],
        confirm: [done],
      });
      render(<EmailManager />);
      const form = await codeForm();
      expect(within(form).getByText(/new@example\.com adresine 6 haneli bir kod gönderdik/)).toBeInTheDocument();
      expect(within(form).getByRole("timer")).toHaveTextContent(/Kalan süre: (?:6:00|5:5\d)$/);
      expect(within(form).getByText("3 deneme hakkın kaldı.")).toBeInTheDocument();
      await waitFor(() => expect(within(form).getByLabelText("Doğrulama kodu")).toHaveFocus());
      expect(api.of("change")).toHaveLength(0);
      expect(sudo.ensureSudo).not.toHaveBeenCalled();

      enterCode(form, "654321");
      await findNotice("new@example.com doğrulandı.");
      expect(api.of("confirm")[0]!.body).toEqual({ code: "654321" });
      // Only the first load asks what is waiting.
      expect(api.of("pending")).toHaveLength(1);
    });

    it("reopens on return from the mail app, but after Vazgeç only offers the same code", async () => {
      const first = waiting("new@example.com", 5, 540, "2026-09-23T00:09:00.000Z");
      const second = waiting("other@example.com", 5, 580, "2026-09-23T00:09:40.000Z");
      const api = mockApi({ email: [{ body: payload() }], pending: [first, first, first, second] });
      const returnToPage = () => act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      render(<EmailManager />);
      const opened = await codeForm();
      expect(api.of("pending")).toHaveLength(1);

      fireEvent.click(within(opened).getByRole("button", { name: "Vazgeç" }));
      const offer = await screen.findByRole("button", { name: "Bekleyen bir kod var — gir" });
      expect(screen.queryByRole("form")).not.toBeInTheDocument();

      returnToPage();
      await waitFor(() => expect(api.of("pending")).toHaveLength(2));
      expect(screen.queryByRole("form")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Bekleyen bir kod var — gir" })).toBeInTheDocument();

      fireEvent.click(offer);
      const reopened = await codeForm();
      expect(within(reopened).getByText(/new@example\.com adresine 6 haneli bir kod gönderdik/)).toBeInTheDocument();
      expect(api.of("pending")).toHaveLength(3);
      expect(screen.queryByRole("button", { name: "Bekleyen bir kod var — gir" })).not.toBeInTheDocument();

      // A different change (asked for elsewhere) is not the one the person closed.
      fireEvent.click(within(reopened).getByRole("button", { name: "Vazgeç" }));
      await screen.findByRole("button", { name: "Bekleyen bir kod var — gir" });
      returnToPage();
      const other = await codeForm();
      expect(within(other).getByText(/other@example\.com adresine 6 haneli bir kod gönderdik/)).toBeInTheDocument();
    });

    it("never opens over a form in use, and drops the offer once nothing waits", async () => {
      const api = mockApi({
        email: [{ body: payload() }],
        pending: [{ body: { pending: null } }, { body: { pending: null } }],
        change: [codeSent],
      });
      render(<EmailManager />);
      await screen.findByRole("heading", { level: 2, name: "Kişisel e-posta" });
      await waitFor(() => expect(api.of("pending")).toHaveLength(1));
      fireEvent.click(screen.getByRole("button", { name: "Kişisel e-posta ekle" }));
      await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(api.of("pending")).toHaveLength(1);

      const addForm = screen.getByRole("form", { name: "Kişisel e-posta ekle" });
      fireEvent.change(within(addForm).getByLabelText("E-posta adresi"), { target: { value: "new@example.com" } });
      fireEvent.click(within(addForm).getByRole("button", { name: "Kod gönder" }));
      fireEvent.click(within(await codeForm()).getByRole("button", { name: "Vazgeç" }));
      await screen.findByRole("button", { name: "Bekleyen bir kod var — gir" });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(screen.queryByRole("button", { name: "Bekleyen bir kod var — gir" })).not.toBeInTheDocument());
      expect(screen.queryByRole("form")).not.toBeInTheDocument();
    });

    it("restores a replacement of the existing personal address as a change", async () => {
      mockApi({ email: [{ body: payload(withPersonal) }], pending: [waiting("new@example.com", 4)] });
      render(<EmailManager />);
      const form = await codeForm();
      expect(within(form).getByText("Kodu girdiğinde ada@example.com yerine bu adres kişisel e-postan olur.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "ada@example.com — Değiştir" })).toBeDisabled();
    });
  });

  describe("changing the personal address", () => {
    it("mails a code to the new address and replaces the old one, primary included, once it is confirmed", async () => {
      const replaced = { personalEmail: "new@example.com", personalEmailVerified: true, email: "new@example.com", primary: "personal" };
      const api = mockApi({
        email: [
          { body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal" }) },
          { body: payload(replaced) },
        ],
        change: [challenge, codeSent],
        confirm: [done],
      });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "ada@example.com — Değiştir" }));
      const form = await screen.findByRole("form", { name: "Kişisel e-postayı değiştir" });
      expect(form).toHaveTextContent("Kodu girene kadar ada@example.com kişisel adresin olarak kalır.");
      expect(form).toHaveTextContent("Birincil adresin de yeni adrese geçer.");
      const input = within(form).getByLabelText("Yeni e-posta adresi");

      fireEvent.change(input, { target: { value: "ADA@example.com" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("Bu adres zaten hesabında kayıtlı.");
      expect(api.of("change")).toHaveLength(0);

      fireEvent.change(input, { target: { value: "new@example.com" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      const code = await codeForm();
      expect(within(code).getByText("Kodu girdiğinde ada@example.com yerine bu adres kişisel e-postan olur.")).toBeInTheDocument();
      expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
      expect(api.of("change")[1]!.body).toEqual({ address: "new@example.com" });
      enterCode(code, "123456");

      await findNotice("new@example.com doğrulandı; kişisel e-postan artık bu adres. ada@example.com ile artık giriş yapamazsın.");
      expect(await screen.findByText("new@example.com", { selector: "strong" })).toBeInTheDocument();
      expect(screen.queryByText("ada@example.com", { selector: "strong" })).not.toBeInTheDocument();
      expect(within(screen.getByRole("group", { name: "Birincil e-posta" })).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
    });

    it("mails a code to a personal address that was never proven instead of calling it already on the account", async () => {
      const unproven = { personalEmail: "ada@example.com", personalEmailVerified: false };
      const api = mockApi({
        email: [{ body: payload(unproven) }, { body: payload(withPersonal) }],
        change: [challenge, codeSent],
        confirm: [done],
      });
      render(<EmailManager />);
      expect(await screen.findByText("Doğrulanmadığı için birincil adres yapılamaz; adresi yeniden yazıp gelen kodla doğrula.")).toBeInTheDocument();
      fireEvent.click(await screen.findByRole("button", { name: "ada@example.com — Değiştir" }));
      const form = await screen.findByRole("form", { name: "Kişisel e-postayı değiştir" });

      fireEvent.change(within(form).getByLabelText("Yeni e-posta adresi"), { target: { value: " ADA@example.com " } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      const code = await codeForm();
      expect(api.of("change")[1]!.body).toEqual({ address: "ada@example.com" });
      expect(within(code).queryByText(/yerine bu adres kişisel e-postan olur/)).not.toBeInTheDocument();
      enterCode(code, "123456");

      await findNotice("ada@example.com doğrulandı.");
      expect(screen.queryByText(/ile artık giriş yapamazsın/)).not.toBeInTheDocument();
      expect(await screen.findByText("Kodla doğrulandı.")).toBeInTheDocument();
    });
  });

  // A1c: a primary set before v2 that is neither the school nor a personal address.
  describe("a legacy primary", () => {
    const legacy = { email: "ada@hotmail.com", primary: "none" };
    const proven = { email: "ada@hotmail.com", primary: "personal", personalEmail: "ada@hotmail.com", personalEmailVerified: true };

    it("shows it as not yet proven as the personal e-mail instead of saying there is none", async () => {
      mockApi({ email: [{ body: payload(legacy) }] });
      const { container } = render(<EmailManager />);

      const row = (await screen.findByText("ada@hotmail.com", { selector: "strong" })).closest<HTMLElement>(".settings-row")!;
      expect(row.closest("section")).toHaveTextContent("Kişisel e-posta");
      expect(within(row).getByText("Kişisel e-posta olarak doğrulanmamış")).toBeInTheDocument();
      expect(row).toHaveTextContent(
        "Birincil adresin; kişisel e-posta olarak henüz doğrulanmadı. Bu adrese gelen 6 haneli kodu girersen kişisel e-postan olur ve birincil adresin olarak kalır.",
      );
      expect(within(row).getByRole("button", { name: "ada@hotmail.com — Kodla doğrula" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Başka bir adres ekle" })).toBeEnabled();
      expect(screen.queryByText("Henüz kişisel e-posta eklemedin.")).not.toBeInTheDocument();
      expect(container).not.toHaveTextContent("okul ya da kişisel adreslerinden biri değil");

      const primary = screen.getByRole("group", { name: "Birincil e-posta" });
      expect(primary).toHaveTextContent(
        "Şu anki birincil adresin ada@hotmail.com; kişisel e-posta olarak henüz doğrulanmadı. Yukarıdan kodla doğrularsan birincil adresin olarak kalır. Ya da aşağıdan okul e-postanı seçebilirsin.",
      );
      expect(within(primary).getAllByRole("radio")).toHaveLength(1);
      expect(within(primary).getByRole("radio", { name: /Okul e-postası/ })).not.toBeChecked();
    });

    it("says the same without a school address to choose instead", async () => {
      mockApi({ email: [{ body: payload({ ...legacy, schoolEmail: null, verifiedYtu: false }) }] });
      render(<EmailManager />);
      const primary = await screen.findByRole("heading", { level: 2, name: "Birincil e-posta" });
      const section = primary.closest("section")!;
      expect(section).toHaveTextContent("Şu anki birincil adresin ada@hotmail.com; kişisel e-posta olarak henüz doğrulanmadı. Yukarıdan kodla doğrularsan birincil adresin olarak kalır.");
      expect(section).not.toHaveTextContent("önce bir kişisel e-posta ekle");
      expect(section).not.toHaveTextContent("Ya da aşağıdan");
    });

    it("proves that very address with the code flow: Sudo mode, the code, then it is the personal e-mail and still the primary", async () => {
      const api = mockApi({
        email: [{ body: payload(legacy) }, { body: payload(proven) }],
        change: [challenge, codeSent],
        confirm: [done],
      });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "ada@hotmail.com — Kodla doğrula" }));
      const start = await screen.findByRole("form", { name: "Birincil adresini doğrula" });
      expect(start).toHaveTextContent(
        "ada@hotmail.com adresine 6 haneli bir doğrulama kodu göndereceğiz; kod 10 dakika geçerli. Kodu girdiğinde bu adres kişisel e-postan olur ve birincil adresin olarak kalır. Göndermeden önce kimliğini doğrulaman istenir.",
      );
      expect(within(start).queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "ada@hotmail.com — Kodla doğrula" })).toBeDisabled();
      fireEvent.click(within(start).getByRole("button", { name: "Kod gönder" }));

      const form = await codeForm();
      expect(within(form).getByText(/ada@hotmail\.com adresine 6 haneli bir kod gönderdik/)).toBeInTheDocument();
      expect(within(form).getByText("Kodu girdiğinde bu adres kişisel e-postan olur; birincil adresin olarak kalır.")).toBeInTheDocument();
      expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
      expect(api.of("change")[1]!.body).toEqual({ address: "ada@hotmail.com" });
      enterCode(form, "123456");

      await findNotice("ada@hotmail.com doğrulandı; artık kişisel e-postan ve birincil adresin olarak kalıyor.");
      expect(api.of("confirm")[0]!.body).toEqual({ code: "123456" });
      const row = (await screen.findByText("Kodla doğrulandı.")).closest<HTMLElement>(".settings-row")!;
      expect(within(row).getByText("ada@hotmail.com", { selector: "strong" })).toBeInTheDocument();
      expect(within(row).getByText("Doğrulandı")).toBeInTheDocument();
      expect(within(screen.getByRole("group", { name: "Birincil e-posta" })).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
      expect(screen.queryByText("Kişisel e-posta olarak doğrulanmamış")).not.toBeInTheDocument();
    });

    it("explains a refusal of the address and mails nothing", async () => {
      const api = mockApi({
        email: [{ body: payload(legacy) }],
        change: [{ status: 409, body: { error: "email_taken", detail: "Bu e-posta adresi başka bir hesapta kayıtlı. Başka bir adres dene.", field: "address" } }],
      });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "ada@hotmail.com — Kodla doğrula" }));
      const start = await screen.findByRole("form", { name: "Birincil adresini doğrula" });
      fireEvent.click(within(start).getByRole("button", { name: "Kod gönder" }));
      expect(await within(start).findByRole("alert")).toHaveTextContent("Bu e-posta adresi başka bir hesapta kayıtlı.");
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
      fireEvent.click(within(start).getByRole("button", { name: "Vazgeç" }));
      await waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
      expect(api.of("confirm")).toHaveLength(0);
    });

    it("does not offer to prove a YTÜ primary as the personal e-mail and says why", async () => {
      const api = mockApi({ email: [{ body: payload({ email: "ada@yildiz.edu.tr", primary: "none" }) }] });
      render(<EmailManager />);
      const prove = await screen.findByRole("button", { name: "ada@yildiz.edu.tr — Kodla doğrula" });
      expect(prove).toBeDisabled();
      expect(prove).toHaveAccessibleDescription("Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.");
      expect(screen.queryByText(/Bu adrese gelen 6 haneli kodu girersen/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Başka bir adres ekle" })).toBeEnabled();
      expect(api.of("change")).toHaveLength(0);
    });

    it("does not offer to prove a club primary and never points to that proof in the primary choice", async () => {
      const api = mockApi({ email: [{ body: payload({ email: "ada@yildizskylab.com", primary: "none" }) }] });
      render(<EmailManager />);
      const prove = await screen.findByRole("button", { name: "ada@yildizskylab.com — Kodla doğrula" });
      expect(prove).toBeDisabled();
      expect(prove).toHaveAccessibleDescription("Kulüp adresleri kişisel e-posta olamaz.");
      expect(screen.queryByText(/Bu adrese gelen 6 haneli kodu girersen/)).not.toBeInTheDocument();
      const primary = screen.getByRole("group", { name: "Birincil e-posta" });
      expect(primary).toHaveTextContent("Şu anki birincil adresin ada@yildizskylab.com; okul ya da kişisel adreslerinden biri değil. Aşağıdan birini seçebilirsin.");
      expect(primary).not.toHaveTextContent("kodla doğrularsan");
      expect(api.of("change")).toHaveLength(0);
      cleanup();
      vi.restoreAllMocks();

      mockApi({ email: [{ body: payload({ email: "ada@yildizskylab.com", primary: "none", schoolEmail: null, verifiedYtu: false }) }] });
      render(<EmailManager />);
      const section = (await screen.findByRole("heading", { level: 2, name: "Birincil e-posta" })).closest("section")!;
      expect(section).toHaveTextContent("Birincil adres seçmek için önce bir kişisel e-posta ekle ya da YTÜ hesabını bağla.");
      expect(section).not.toHaveTextContent("kodla doğrularsan");
    });

    it("puts the SPI's school-domain refusal in the proof panel", async () => {
      mockApi({
        email: [{ body: payload(legacy) }],
        change: [{ status: 400, body: { error: "email_school_domain", detail: "Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.", field: "address" } }],
      });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "ada@hotmail.com — Kodla doğrula" }));
      const start = await screen.findByRole("form", { name: "Birincil adresini doğrula" });
      fireEvent.click(within(start).getByRole("button", { name: "Kod gönder" }));
      expect(await within(start).findByRole("alert")).toHaveTextContent("Okul adresi mezun olunca kapanabilir; okul dışı bir adres gir.");
      expect(screen.queryByRole("form", { name: "Doğrulama kodunu gir" })).not.toBeInTheDocument();
    });

    it("brings back a code already mailed to it as its proof", async () => {
      mockApi({ email: [{ body: payload(legacy) }], pending: [waiting("ada@hotmail.com", 4)] });
      render(<EmailManager />);
      const form = await codeForm();
      expect(within(form).getByText("Kodu girdiğinde bu adres kişisel e-postan olur; birincil adresin olarak kalır.")).toBeInTheDocument();
      expect(within(form).getByText("4 deneme hakkın kaldı.")).toBeInTheDocument();
    });

    it("accepts the address typed into the add form too, since the account does not own it as personal yet", async () => {
      const api = mockApi({ email: [{ body: payload(legacy) }], change: [codeSent] });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "Başka bir adres ekle" }));
      const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      fireEvent.change(within(form).getByLabelText("E-posta adresi"), { target: { value: "ADA@hotmail.com" } });
      fireEvent.click(within(form).getByRole("button", { name: "Kod gönder" }));
      await codeForm();
      expect(api.of("change")[0]!.body).toEqual({ address: "ada@hotmail.com" });
    });
  });

  describe("primary address", () => {
    it("switches the primary behind Sudo mode and re-reads the addresses", async () => {
      const api = mockApi({
        email: [{ body: payload(withPersonal) }, { body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal" }) }],
        primary: [challenge, done],
      });
      render(<EmailManager />);
      const group = await screen.findByRole("group", { name: "Birincil e-posta" });
      fireEvent.click(within(group).getByRole("radio", { name: /Kişisel e-posta/ }));
      const save = screen.getByRole("button", { name: "Birincil adresi kaydet" });
      expect(save).toBeEnabled();
      fireEvent.click(save);

      const notice = await findNotice("Birincil adresin güncellendi. SKY LAB postaları artık ada@example.com adresine gider.");
      await waitFor(() => expect(notice).toHaveFocus());
      expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
      expect(api.of("primary")[1]!.body).toEqual({ which: "personal" });
      // The selector is rebuilt from the re-read addresses, not from the click.
      const refreshed = screen.getByRole("group", { name: "Birincil e-posta" });
      expect(within(refreshed).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
      expect(screen.getByRole("button", { name: "Birincil adresi kaydet" })).toBeDisabled();
    });

    it("never offers a club Personal e-mail kept from before the rule as the primary, unless it already is", async () => {
      const club = { personalEmail: "ada@yildizskylab.com", personalEmailVerified: true };
      // Even a BFF that still sends the nudge: the page never shows it for this address.
      mockApi({ email: [{ body: payload({ ...club, primaryEmailNudge: "make-personal-primary" }) }] });
      render(<EmailManager />);
      const group = await screen.findByRole("group", { name: "Birincil e-posta" });
      const option = within(group).getByRole("radio", { name: /Kişisel e-posta/ });
      expect(option).toBeDisabled();
      expect(option).toHaveAccessibleDescription("Kulüp adresleri birincil e-posta olamaz.");
      expect(screen.queryByRole("button", { name: "Kişisel adresi birincil yap" })).not.toBeInTheDocument();
      cleanup();
      vi.restoreAllMocks();

      mockApi({ email: [{ body: payload({ ...club, email: "ada@yildizskylab.com", primary: "personal" }) }] });
      render(<EmailManager />);
      const current = within(await screen.findByRole("group", { name: "Birincil e-posta" })).getByRole("radio", { name: /Kişisel e-posta/ });
      expect(current).toBeChecked();
      expect(current).toBeEnabled();
    });

    it("relays a refusal for an unproven school address with the way to the YTÜ link", async () => {
      mockApi({
        email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal" }) }],
        primary: [{
          status: 409,
          body: {
            error: "email_not_verified",
            detail: "Bu adres henüz kanıtlanmadı. Kişisel adres için adrese gönderilen kodu gir; okul adresi için YTÜ hesabını bağla.",
          },
        }],
      });
      render(<EmailManager />);
      const group = await screen.findByRole("group", { name: "Birincil e-posta" });
      fireEvent.click(within(group).getByRole("radio", { name: /Okul e-postası/ }));
      fireEvent.click(screen.getByRole("button", { name: "Birincil adresi kaydet" }));
      expect(await screen.findByText(/okul adresi için YTÜ hesabını bağla/, { selector: ".security-feedback span" })).toBeInTheDocument();
      expect(screen.getAllByRole("link", { name: "YTÜ hesabını bağla" }).some((link) => link.getAttribute("href") === "/identity")).toBe(true);
    });
  });

  describe("removing the personal address", () => {
    it("confirms, runs Sudo mode and re-reads the addresses", async () => {
      const api = mockApi({
        email: [{ body: payload(withPersonal) }, { body: payload() }],
        personal: [challenge, done],
      });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "ada@example.com — Kaldır" }));
      const dialog = await screen.findByRole("dialog", { name: "Kişisel e-posta kaldırılsın mı?" });
      expect(dialog).toHaveTextContent("ada@example.com hesabından kaldırılacak. Bu adresle artık giriş yapamazsın.");
      expect(dialog).toHaveTextContent("Onayladıktan sonra kimliğini doğrulaman istenir.");
      fireEvent.click(within(dialog).getByRole("button", { name: "Kaldır" }));

      await findNotice("Kişisel e-postan kaldırıldı.");
      expect(api.of("personal")[1]!.init).toMatchObject({ method: "DELETE", headers: { "x-csrf-token": csrfToken } });
      expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
      expect(await screen.findByRole("button", { name: "Kişisel e-posta ekle" })).toBeEnabled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("says the school address takes over when a primary personal address is removed and one can", async () => {
      mockApi({
        email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal" }) }],
        personal: [{
          status: 409,
          body: {
            error: "no_fallback_email",
            detail: "Kişisel e-posta şu anda birincil adresin ve yerine geçebilecek, YTÜ hesabıyla kanıtlanmış bir okul e-postan yok; kaldırılırsa giriş yapabileceğin bir adres kalmaz. Önce YTÜ hesabını bağla ya da başka bir kişisel adres ekle.",
          },
        }],
      });
      render(<EmailManager />);
      fireEvent.click(await screen.findByRole("button", { name: "ada@example.com — Kaldır" }));
      const dialog = await screen.findByRole("dialog", { name: "Kişisel e-posta kaldırılsın mı?" });
      expect(dialog).toHaveTextContent("Bu adres birincil adresin; kaldırınca SKY LAB postaları okul e-postana gider.");
      // Should the account have changed since the page loaded, the SPI's refusal is shown and nothing is lost.
      fireEvent.click(within(dialog).getByRole("button", { name: "Kaldır" }));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent("kaldırılırsa giriş yapabileceğin bir adres kalmaz");
      expect(dialog).toBeInTheDocument();
    });

    it("does not offer removing a primary personal address that nothing can replace, and says what to do instead", async () => {
      const api = mockApi({ email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal", verifiedYtu: false }) }] });
      render(<EmailManager />);
      const remove = await screen.findByRole("button", { name: "ada@example.com — Kaldır" });
      expect(remove).toBeDisabled();
      expect(remove).toHaveAccessibleDescription(
        "Bu adres birincil adresin ve yerine geçebilecek, YTÜ hesabınla doğrulanmış bir okul e-postan yok; kaldırırsan giriş yapabileceğin bir adres kalmaz. YTÜ hesabını bağlayabilir ya da adresi değiştirebilirsin.",
      );
      const personal = screen.getByText("ada@example.com", { selector: "strong" }).closest<HTMLElement>("section")!;
      expect(within(personal).getByRole("link", { name: "YTÜ hesabını bağla" })).toHaveAttribute("href", "/identity");
      expect(screen.getByRole("button", { name: "ada@example.com — Değiştir" })).toBeEnabled();
      fireEvent.click(remove);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(api.of("personal")).toHaveLength(0);
      cleanup();
      vi.restoreAllMocks();

      // Linked to YTÜ but without a school address yet: still nothing to fall back to, and no link to offer.
      mockApi({ email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal", schoolEmail: null, verifiedYtu: true }) }] });
      render(<EmailManager />);
      expect(await screen.findByRole("button", { name: "ada@example.com — Kaldır" })).toBeDisabled();
      expect(screen.queryByRole("link", { name: "YTÜ hesabını bağla" })).not.toBeInTheDocument();
    });
  });
  describe("K4c primary e-mail nudge", () => {
    const nudgeRegion = () => screen.findByRole("region", { name: "Okul adresin kapanırsa hesabına ulaşamayabilirsin" });

    it("takes a school-primary person with a proven personal address to the primary choice, preselected, then through Sudo mode", async () => {
      const api = mockApi({
        email: [
          { body: payload({ ...withPersonal, primaryEmailNudge: "make-personal-primary" }) },
          { body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal", primaryEmailNudge: null }) },
        ],
        primary: [challenge, done],
      });
      render(<EmailManager />);
      const region = await nudgeRegion();
      expect(region).toHaveTextContent("ada@example.com");
      expect(within(region).queryByRole("link")).not.toBeInTheDocument();

      fireEvent.click(within(region).getByRole("button", { name: "Kişisel adresi birincil yap" }));
      const group = screen.getByRole("group", { name: "Birincil e-posta" });
      expect(within(group).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
      const save = screen.getByRole("button", { name: "Birincil adresi kaydet" });
      await waitFor(() => expect(save).toHaveFocus());
      expect(api.of("primary")).toHaveLength(0);

      fireEvent.click(save);
      const notice = await findNotice("Birincil adresin güncellendi. SKY LAB postaları artık ada@example.com adresine gider.");
      await waitFor(() => expect(notice).toHaveFocus());
      expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
      expect(api.of("primary").map((call) => call.body)).toEqual([{ which: "personal" }, { which: "personal" }]);
      expect(screen.queryByRole("region", { name: "Okul adresin kapanırsa hesabına ulaşamayabilirsin" })).not.toBeInTheDocument();
    });

    it("opens the existing add form for a school-primary person without a personal address", async () => {
      mockApi({ email: [{ body: payload({ primaryEmailNudge: "add-personal" }) }] });
      render(<EmailManager />);
      const region = await nudgeRegion();
      fireEvent.click(within(region).getByRole("button", { name: "Kişisel adres ekle" }));

      const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      expect(within(form).getByLabelText("E-posta adresi")).toHaveFocus();
      expect(within(region).getByRole("button", { name: "Kişisel adres ekle" })).toBeDisabled();
      fireEvent.click(within(form).getByRole("button", { name: "Vazgeç" }));
      await waitFor(() => expect(within(region).getByRole("button", { name: "Kişisel adres ekle" })).toHaveFocus());
    });

    it("shows no nudge when the answer names none", async () => {
      mockApi({ email: [{ body: payload() }] });
      render(<EmailManager />);
      await screen.findByRole("group", { name: "Birincil e-posta" });
      expect(screen.queryByRole("region", { name: "Okul adresin kapanırsa hesabına ulaşamayabilirsin" })).not.toBeInTheDocument();
    });

    it("never shows a nudge the addresses contradict", async () => {
      mockApi({ email: [{ body: payload({ primaryEmailNudge: "make-personal-primary" }) }] });
      render(<EmailManager />);
      await screen.findByRole("group", { name: "Birincil e-posta" });
      expect(screen.queryByRole("region", { name: "Okul adresin kapanırsa hesabına ulaşamayabilirsin" })).not.toBeInTheDocument();
    });

    it("arrives from the home page on the preselected primary choice and drops the intent from the address", async () => {
      const replaceState = vi.spyOn(window.history, "replaceState");
      mockApi({ email: [{ body: payload({ ...withPersonal, primaryEmailNudge: "make-personal-primary" }) }] });
      render(<EmailManager intent="make-personal-primary" />);
      const group = await screen.findByRole("group", { name: "Birincil e-posta" });
      expect(within(group).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
      await waitFor(() => expect(screen.getByRole("button", { name: "Birincil adresi kaydet" })).toHaveFocus());
      expect(replaceState).toHaveBeenCalledWith(null, "", "/email");
    });

    it("arrives from the home page on the add form, unless a code is already waiting", async () => {
      mockApi({ email: [{ body: payload({ primaryEmailNudge: "add-personal" }) }] });
      render(<EmailManager intent="add-personal" />);
      const form = await screen.findByRole("form", { name: "Kişisel e-posta ekle" });
      await waitFor(() => expect(within(form).getByLabelText("E-posta adresi")).toHaveFocus());
      cleanup();
      vi.restoreAllMocks();

      mockApi({
        email: [{ body: payload({ primaryEmailNudge: "add-personal" }) }],
        pending: [waiting("ada@example.com", 5)],
      });
      render(<EmailManager intent="add-personal" />);
      expect(await codeForm()).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Kişisel e-posta ekle" })).not.toBeInTheDocument();
    });

    it("ignores an intent the addresses no longer allow", async () => {
      mockApi({ email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal" }) }] });
      render(<EmailManager intent="add-personal" />);
      const group = await screen.findByRole("group", { name: "Birincil e-posta" });
      await waitFor(() => expect(screen.getByRole("button", { name: "ada@example.com — Değiştir" })).toBeEnabled());
      expect(screen.queryByRole("form")).not.toBeInTheDocument();
      expect(within(group).getByRole("radio", { name: /Kişisel e-posta/ })).toBeChecked();
    });
  });

  describe("SkyNotify delivery warning", () => {
    const warning = "Bu adrese posta ulaşmıyor.";

    function rowOf(address: string) {
      return screen.getByText(address, { selector: "strong" }).closest<HTMLElement>(".settings-row")!;
    }

    it("shows no warning when nothing is undeliverable", async () => {
      mockApi({ email: [{ body: payload({ ...withPersonal, undeliverable: [] }) }] });
      render(<EmailManager />);
      await screen.findByRole("heading", { level: 2, name: "Okul e-postası" });
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "ada@std.yildiz.edu.tr" })).not.toBeInTheDocument();
    });

    it("puts the line only on the primary address's row, tied to it by aria-describedby", async () => {
      mockApi({ email: [{ body: payload({ ...withPersonal, undeliverable: ["primary"] }) }] });
      render(<EmailManager />);
      const school = await screen.findByRole("group", { name: "ada@std.yildiz.edu.tr" });
      expect(school).toHaveAccessibleDescription(warning);
      expect(within(school).getByText(warning)).toBeInTheDocument();
      expect(within(rowOf("ada@example.com")).queryByText(warning)).not.toBeInTheDocument();
      expect(screen.getAllByText(warning)).toHaveLength(1);
    });

    it("follows the primary to the personal row when the personal address is primary", async () => {
      mockApi({ email: [{ body: payload({ ...withPersonal, email: "ada@example.com", primary: "personal", undeliverable: ["primary"] }) }] });
      render(<EmailManager />);
      const personal = await screen.findByRole("group", { name: "ada@example.com" });
      expect(personal).toHaveAccessibleDescription(warning);
      expect(within(rowOf("ada@std.yildiz.edu.tr")).queryByText(warning)).not.toBeInTheDocument();
    });

    it("warns on the school and the personal row separately", async () => {
      mockApi({ email: [{ body: payload({ ...withPersonal, undeliverable: ["school"] }) }] });
      render(<EmailManager />);
      expect(await screen.findByRole("group", { name: "ada@std.yildiz.edu.tr" })).toHaveAccessibleDescription(warning);
      expect(within(rowOf("ada@example.com")).queryByText(warning)).not.toBeInTheDocument();
      cleanup();
      vi.restoreAllMocks();

      mockApi({ email: [{ body: payload({ ...withPersonal, undeliverable: ["personal"] }) }] });
      render(<EmailManager />);
      expect(await screen.findByRole("group", { name: "ada@example.com" })).toHaveAccessibleDescription(warning);
      expect(within(rowOf("ada@std.yildiz.edu.tr")).queryByText(warning)).not.toBeInTheDocument();
      // The person cannot lift it here: the row offers only its usual actions.
      expect(within(rowOf("ada@example.com")).getAllByRole("button").map((button) => button.textContent)).toEqual(["Değiştir", "Kaldır"]);
    });

    it("warns on a legacy primary's row", async () => {
      mockApi({ email: [{ body: payload({ email: "ada@hotmail.com", primary: "none", undeliverable: ["primary"] }) }] });
      render(<EmailManager />);
      expect(await screen.findByRole("group", { name: "ada@hotmail.com" })).toHaveAccessibleDescription(warning);
      expect(within(rowOf("ada@std.yildiz.edu.tr")).queryByText(warning)).not.toBeInTheDocument();
    });

    it("works as before when the answer carries no delivery state (an older BFF or SkyNotify unreachable)", async () => {
      mockApi({ email: [{ body: payload(withPersonal) }] });
      render(<EmailManager />);
      expect(await screen.findByRole("heading", { level: 2, name: "Kişisel e-posta" })).toBeInTheDocument();
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    });
  });
});

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SkyPassWallets } from "@/components/skypass-wallets";

const sudo = vi.hoisted(() => ({
  ensureSudo: vi.fn(),
  invalidateSudo: vi.fn(),
  sudoExpiresAt: null as Date | null,
}));

vi.mock("@/components/sudo-provider", () => ({ useSudo: () => sudo }));

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1";
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15";
const iphoneChrome = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/149.0.0.0 Mobile/15E148 Safari/604.1";
const linux = "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0";
const android = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

function onDevice(userAgent: string, touchPoints = 0) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: touchPoints });
}

type Wallets = Partial<Pick<Parameters<typeof SkyPassWallets>[0], "google" | "apple">>;

function wallets({ google = { issued: false }, apple = { available: true, issued: false } }: Wallets = {}) {
  return <SkyPassWallets google={google} apple={apple} csrfToken="session-bound-csrf" />;
}

function answer(value: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify({ status, ...value }), { status, headers: { "content-type": "application/problem+json" } });
}

const googleHalf = () => screen.getByRole("region", { name: "Google Cüzdan" });
const appleHalf = () => screen.getByRole("region", { name: "Apple Cüzdan" });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sudo.sudoExpiresAt = new Date(Date.now() + 5 * 60_000);
  sudo.ensureSudo.mockResolvedValue(true);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  onDevice(mac);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "maxTouchPoints");
});

describe("SkyPassWallets on a Mac", () => {
  it("puts both buttons in one box under one title", () => {
    render(wallets());
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeInTheDocument();
    expect(within(appleHalf()).getByRole("button", { name: "Apple Cüzdan’a ekle" })).toBeInTheDocument();
    expect(screen.queryByText(/etkin/)).not.toBeInTheDocument();
  });

  it("says whose pass is active, each beside its own button", () => {
    render(wallets({ google: { issued: true }, apple: { available: true, issued: true } }));
    expect(googleHalf()).toHaveTextContent("Google Cüzdan pası etkin.");
    expect(within(googleHalf()).getByRole("button", { name: "Pası kaldır" })).toBeEnabled();
    expect(appleHalf()).toHaveTextContent("Apple Cüzdan kartı etkin.");
    expect(within(appleHalf()).getByRole("button", { name: "Kartı iptal et" })).toBeEnabled();
  });

  it("keeps Apple's error in Apple's half", async () => {
    fetchMock.mockResolvedValue(answer({ title: "Apple Cüzdan kullanılamıyor", detail: "Kapalı.", code: "skypass_apple_wallet_off" }, 503));
    render(wallets());
    fireEvent.click(screen.getByRole("button", { name: "Apple Cüzdan’a ekle" }));

    expect(await within(appleHalf()).findByRole("alert")).toHaveTextContent("Apple Cüzdan kullanılamıyor");
    expect(within(appleHalf()).queryByRole("button")).not.toBeInTheDocument();
    // The error says it; no second line repeats it.
    expect(screen.getAllByText(/kullanılamıyor/)).toHaveLength(1);
    await waitFor(() => expect(appleHalf()).toHaveFocus());
    expect(within(googleHalf()).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeEnabled();
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
  });

  it("keeps Google's error in Google's half", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    fetchMock.mockResolvedValue(answer({ title: "Google Cüzdan kullanılamıyor", detail: "Kapalı.", code: "skypass_google_wallet_off" }, 503));
    render(wallets());
    const add = screen.getByRole("button", { name: "Google Cüzdana ekle" });
    add.focus();
    fireEvent.click(add);

    expect(await within(googleHalf()).findByRole("alert")).toHaveTextContent("Google Cüzdan kullanılamıyor");
    // The button is gone, so the focus stays in its half
    expect(add).not.toBeInTheDocument();
    await waitFor(() => expect(googleHalf()).toHaveFocus());
    expect(within(appleHalf()).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(appleHalf()).getByRole("button", { name: "Apple Cüzdan’a ekle" })).toBeEnabled();
  });

  it("ends the Apple pass and gives the focus back to its button", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    render(wallets({ apple: { available: true, issued: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Kartı iptal et" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Apple Cüzdan kartı iptal edilsin mi?" }))
      .getByRole("button", { name: "Kartı iptal et" }));

    // The page is hidden from roles until the dialog has closed.
    await waitFor(() => expect(within(appleHalf()).getByText("Kart iptal edildi.")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith("/api/account/skypass/wallet/apple", expect.objectContaining({ method: "DELETE" }));
    expect(appleHalf()).not.toHaveTextContent("etkin");
    await waitFor(() => expect(screen.getByRole("button", { name: "Apple Cüzdan’a ekle" })).toHaveFocus());
  });

  it("offers only to end the pass while core's certificate is expired", async () => {
    render(wallets({ apple: { available: false, issued: true } }));
    expect(appleHalf()).toHaveTextContent("Apple Cüzdan için şu anda yeni kart verilemiyor.");
    expect(within(appleHalf()).getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Kartı iptal et" })]);
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);

    // Afterwards the half still says why there is no button.
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole("button", { name: "Kartı iptal et" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Kartı iptal et" }));
    await waitFor(() => expect(appleHalf()).toHaveTextContent("Kart iptal edildi.Apple Cüzdan şu anda kullanılamıyor."));
  });
});

const openOnIphone = "iPhone kullanıyorsan bu sayfayı iPhone’unda aç.";

describe("SkyPassWallets elsewhere", () => {
  it.each([["Windows", windows], ["desktop Linux", linux]])("adds one quiet line for iPhone owners on %s", (_name, userAgent) => {
    onDevice(userAgent);
    render(wallets());
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeInTheDocument();
    expect(within(googleHalf()).getByText(openOnIphone)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Apple Cüzdan" })).not.toBeInTheDocument();
  });

  it("leaves Android to Google alone", () => {
    onDevice(android, 5);
    const { container } = render(wallets());
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/Apple|iPhone/);
  });

  it.each([["Windows", windows, 0], ["Android", android, 5]])("lets an active Apple pass be ended from %s", async (_name, userAgent, touchPoints) => {
    onDevice(userAgent, touchPoints);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    render(wallets({ apple: { available: false, issued: true } }));
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeInTheDocument();
    expect(appleHalf()).toHaveTextContent("Apple Cüzdan kartı etkin. Telefonunu kaybettiysen iptal et.");
    expect(appleHalf()).not.toHaveTextContent("verilemiyor");

    fireEvent.click(within(appleHalf()).getByRole("button", { name: "Kartı iptal et" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Kartı iptal et" }));
    await waitFor(() => expect(appleHalf()).toHaveTextContent(/^Kart iptal edildi\.$/));
    await waitFor(() => expect(appleHalf()).toHaveFocus());
  });

  it("keeps Apple's own box on an iPhone without a Google pass", () => {
    onDevice(iphone, 5);
    render(wallets({ apple: { available: true, issued: true } }));
    expect(screen.queryByRole("region", { name: "Google Cüzdan" })).not.toBeInTheDocument();
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
    expect(screen.getByText("Kart etkin.")).toBeInTheDocument();
  });

  it("lets an active Google pass be ended from an iPhone, after Apple's half", async () => {
    onDevice(iphone, 5);
    render(wallets({ google: { issued: true } }));
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
    expect(screen.getAllByRole("region")).toEqual([appleHalf(), googleHalf()]);
    expect(within(appleHalf()).getByRole("button", { name: "Apple Cüzdan’a ekle" })).toBeInTheDocument();
    expect(googleHalf()).toHaveTextContent("Google Cüzdan pası etkin.");
    expect(within(googleHalf()).getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Pası kaldır" })]);

    // No button is left in Google's half afterwards, so the focus stays in it.
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole("button", { name: "Pası kaldır" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Pası kaldır" }));
    await waitFor(() => expect(googleHalf()).toHaveTextContent(/^Pas kaldırıldı\.$/));
    await waitFor(() => expect(googleHalf()).toHaveFocus());
  });

  it("still says where to open the page beside an active Google pass", () => {
    onDevice(iphoneChrome, 5);
    render(wallets({ google: { issued: true } }));
    expect(appleHalf()).toHaveTextContent("Apple Cüzdan’a eklemek için bu sayfayı Safari’de aç.");
  });

  it("draws one wallet's own box where core offers only that one", () => {
    onDevice(windows);
    const { unmount } = render(wallets({ apple: null }));
    expect(within(googleHalf()).getByText("SkyPass")).toBeInTheDocument();
    expect(screen.queryByText(openOnIphone)).not.toBeInTheDocument();
    unmount();
    render(wallets({ google: null }));
    expect(within(appleHalf()).getByText("SkyPass")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Google Cüzdan" })).not.toBeInTheDocument();
  });

  it("keeps Apple's own box everywhere, from the server on, where core offers only Apple", () => {
    const appleOnly = wallets({ google: null });
    expect(renderToString(appleOnly)).toContain("SkyPass");
    onDevice(android, 5);
    render(appleOnly);
    expect(appleHalf()).toHaveTextContent("iPhone’unda Safari’de ya da Mac’inde aç");
  });

  it("draws nothing without a wallet, and one title on the server with both", () => {
    const { container } = render(<SkyPassWallets google={null} apple={null} csrfToken="session-bound-csrf" />);
    expect(container).toBeEmptyDOMElement();
    expect(renderToString(wallets()).match(/SkyPass/g)).toHaveLength(1);
  });
});

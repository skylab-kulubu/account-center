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
    expect(appleHalf()).toHaveFocus();
    expect(within(googleHalf()).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeEnabled();
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
  });

  it("keeps Google's error in Google's half", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    fetchMock.mockResolvedValue(answer({ title: "Google Cüzdan kullanılamıyor", detail: "Kapalı.", code: "skypass_google_wallet_off" }, 503));
    render(wallets());
    fireEvent.click(screen.getByRole("button", { name: "Google Cüzdana ekle" }));

    expect(await within(googleHalf()).findByRole("alert")).toHaveTextContent("Google Cüzdan kullanılamıyor");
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

  it("offers only to end the pass while core's certificate is expired", () => {
    render(wallets({ apple: { available: false, issued: true } }));
    expect(appleHalf()).toHaveTextContent("Apple Cüzdan için şu anda yeni kart verilemiyor.");
    expect(within(appleHalf()).getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Kartı iptal et" })]);
    expect(screen.getAllByText("SkyPass")).toHaveLength(1);
  });
});

describe("SkyPassWallets elsewhere", () => {
  it("shows an iPhone Apple's box only", () => {
    onDevice(iphone, 5);
    render(wallets({ apple: { available: true, issued: true } }));
    expect(screen.queryByRole("region", { name: "Google Cüzdan" })).not.toBeInTheDocument();
    expect(screen.getByText("SkyPass")).toBeInTheDocument();
    expect(screen.getByText("Kart etkin.")).toBeInTheDocument();
  });

  it("leaves other devices each wallet's own box", () => {
    onDevice(windows);
    render(wallets());
    expect(screen.getAllByRole("list")).toHaveLength(2);
    expect(within(googleHalf()).getByRole("button", { name: "Google Cüzdana ekle" })).toBeInTheDocument();
    expect(appleHalf()).toHaveTextContent("iPhone’unda Safari’de ya da Mac’inde aç");
  });

  it("draws one wallet's own box where core offers only that one", () => {
    const { unmount } = render(wallets({ apple: null }));
    expect(within(googleHalf()).getByText("SkyPass")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Apple Cüzdan" })).not.toBeInTheDocument();
    unmount();
    render(wallets({ google: null }));
    expect(within(appleHalf()).getByText("SkyPass")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Google Cüzdan" })).not.toBeInTheDocument();
  });

  it("draws nothing without a wallet, and one title on the server with both", () => {
    const { container } = render(<SkyPassWallets google={null} apple={null} csrfToken="session-bound-csrf" />);
    expect(container).toBeEmptyDOMElement();
    expect(renderToString(wallets()).match(/SkyPass/g)).toHaveLength(1);
  });
});

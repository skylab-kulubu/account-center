import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppleWalletCard, applePlatform } from "@/components/apple-wallet-card";

const sudo = vi.hoisted(() => ({
  ensureSudo: vi.fn(),
  invalidateSudo: vi.fn(),
  sudoExpiresAt: null as Date | null,
}));

vi.mock("@/components/sudo-provider", () => ({ useSudo: () => sudo }));

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1";
const iphoneChrome = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/149.0.0.0 Mobile/15E148 Safari/604.1";
const iphoneEdge = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 EdgiOS/149.0.0.0 Mobile/15E148 Safari/605.1.15";
const iphoneNamedLast = `${iphone} Ddg/26.5`;
const iphoneNamedInside = iphone.replace(" Mobile/", " YaBrowser/26.5 Mobile/");
const iphoneWebView = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

const passBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
const passType = "application/vnd.apple.pkpass";

function pass() {
  return new Response(passBytes, { headers: { "content-type": passType } });
}

function problem(value: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify({ status, ...value }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });
}

function renderCard({ available = true, issued = false } = {}) {
  return render(<AppleWalletCard available={available} initialIssued={issued} csrfToken="session-bound-csrf" />);
}

function addButton() {
  return screen.getByRole("button", { name: "Apple Cüzdan’a ekle" });
}

function onDevice(userAgent: string, touchPoints = 0) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: touchPoints });
}

let fetchMock: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn>;
let createObjectURL: ReturnType<typeof vi.fn>;
let downloads: Array<{ href: string; download: string }>;

beforeEach(() => {
  sudo.sudoExpiresAt = new Date(Date.now() + 5 * 60_000);
  sudo.ensureSudo.mockResolvedValue(true);
  fetchMock = vi.fn();
  assign = vi.fn();
  createObjectURL = vi.fn(() => "blob:https://my.yildizskylab.com/pass");
  downloads = [];
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, assign });
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(this: HTMLAnchorElement) {
    downloads.push({ href: this.href, download: this.download });
  });
  onDevice(iphone, 5);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "maxTouchPoints");
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

describe("applePlatform", () => {
  it("knows where a pass can be added from a web page", () => {
    expect(applePlatform(iphone, 5)).toBe("iphone");
    expect(applePlatform(iphoneChrome, 5)).toBe("iphone-other-browser");
    expect(applePlatform(iphoneEdge, 5)).toBe("iphone-other-browser");
    expect(applePlatform(iphoneNamedLast, 5)).toBe("iphone-other-browser");
    expect(applePlatform(iphoneNamedInside, 5)).toBe("iphone-other-browser");
    expect(applePlatform(iphoneWebView, 5)).toBe("iphone-other-browser");
    expect(applePlatform(mac, 0)).toBe("mac");
    expect(applePlatform(mac, 5)).toBe("other"); // an iPad
    expect(applePlatform(windows, 0)).toBe("other");
  });
});

describe("AppleWalletCard", () => {
  it("sends Safari on an iPhone to the pass, typed as one", async () => {
    fetchMock.mockResolvedValue(pass());
    renderCard();

    fireEvent.click(addButton());

    await waitFor(() => expect(assign).toHaveBeenCalledWith("blob:https://my.yildizskylab.com/pass"));
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe(passType);
    expect(blob.size).toBe(passBytes.byteLength);
    expect(downloads).toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith("/api/account/skypass/wallet/apple", expect.objectContaining({
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-csrf-token": "session-bound-csrf" },
    }));
    expect(await screen.findByText("Kart etkin.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kartı iptal et" })).toBeInTheDocument();
    expect(addButton()).toBeEnabled();
  });

  it("gives a Mac the file", async () => {
    onDevice(mac);
    fetchMock.mockResolvedValue(pass());
    renderCard();

    fireEvent.click(addButton());

    expect(await screen.findByText(/SkyPass\.pkpass indirildi/)).toBeInTheDocument();
    expect(downloads).toEqual([{ href: "blob:https://my.yildizskylab.com/pass", download: "SkyPass.pkpass" }]);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ["another device", windows, 0, /iPhone’unda Safari’de ya da Mac’inde aç/],
    ["an iPad", mac, 5, /iPhone’unda Safari’de ya da Mac’inde aç/],
    ["another browser on an iPhone", iphoneChrome, 5, /Safari’de aç/],
  ])("tells %s where to open the page instead of a button", (_name, userAgent, touchPoints, text) => {
    onDevice(userAgent, touchPoints);
    renderCard();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("verifies first without a fresh Sudo proof, then goes on by itself", async () => {
    sudo.sudoExpiresAt = null;
    fetchMock.mockResolvedValue(pass());
    renderCard();

    fireEvent.click(addButton());

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(sudo.ensureSudo).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing and stays quiet when the person closes the Sudo dialog", async () => {
    sudo.sudoExpiresAt = null;
    sudo.ensureSudo.mockResolvedValue(false);
    renderCard();

    fireEvent.click(addButton());

    await waitFor(() => expect(addButton()).toBeEnabled());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(addButton()).toHaveFocus());
  });

  it("verifies again once when the server says the proof is gone", async () => {
    fetchMock.mockResolvedValueOnce(problem({ error: "sudo_required" }, 428)).mockResolvedValueOnce(pass());
    renderCard();

    fireEvent.click(addButton());

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(sudo.invalidateSudo).toHaveBeenCalled();
    expect(sudo.ensureSudo).toHaveBeenCalledWith({ challenged: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("starts one request for a double click", async () => {
    let answer: (value: Response) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { answer = resolve; }));
    renderCard();

    const button = addButton();
    button.click();
    button.click();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    answer(pass());

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, { title: "Apple Cüzdan kartı alınamadı", detail: "Hesabın silinmeyi bekliyor." }, /silinmeyi bekliyor/],
    [409, { title: "Apple Cüzdan kartı alınamadı", detail: "Yeniden dene.", code: "skypass_wallet_pass_ended" }, /Yeniden dene/],
    [429, { title: "Çok fazla deneme", detail: "Biraz bekle.", retryAfterSeconds: 42 }, /42 saniye sonra yeniden dene/],
  ])("explains a %i and keeps the button", async (status, body, text) => {
    fetchMock.mockResolvedValue(problem(body, status));
    renderCard();

    fireEvent.click(addButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(addButton()).toBeEnabled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("takes the pass as gone on a 410", async () => {
    fetchMock.mockResolvedValue(problem({ title: "Kart iptal edilmiş", detail: "Yeniden ekle.", code: "skypass_apple_pass_revoked" }, 410));
    renderCard({ issued: true });

    fireEvent.click(addButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Kart iptal edilmiş");
    expect(screen.queryByText("Kart etkin.")).not.toBeInTheDocument();
    expect(addButton()).toBeEnabled();
  });

  it("hides the button once core says Apple Wallet is off", async () => {
    fetchMock.mockResolvedValue(problem({ title: "Apple Cüzdan kullanılamıyor", detail: "Kapalı.", code: "skypass_apple_wallet_off" }, 503));
    renderCard();

    fireEvent.click(addButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Apple Cüzdan kullanılamıyor");
    expect(screen.getByText("Apple Cüzdan şu anda kullanılamıyor.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("region", { name: "Apple Cüzdan" })).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Apple Cüzdan’a ekle" })).not.toBeInTheDocument();
  });

  it("offers only to end the pass while core's certificate is expired", () => {
    renderCard({ available: false, issued: true });
    expect(screen.getByText("Kart etkin. Apple Cüzdan için şu anda yeni kart verilemiyor.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apple Cüzdan’a ekle" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kartı iptal et" })).toBeEnabled();
  });

  it("never hands over an answer that is not a pass", async () => {
    fetchMock.mockResolvedValue(new Response("<html></html>", { headers: { "content-type": "text/html" } }));
    renderCard();

    fireEvent.click(addButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Apple Cüzdan kartı alınamadı");
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(screen.queryByText("Kart etkin.")).not.toBeInTheDocument();
  });

  it("offers a new login on 401 and reports a network failure", async () => {
    fetchMock.mockResolvedValueOnce(problem({ title: "Yeniden giriş yapman gerekiyor", detail: "Oturum." }, 401));
    renderCard();
    fireEvent.click(addButton());
    expect(await screen.findByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute("href", "/login?returnTo=%2Fclub-profile");

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(addButton());
    expect(await screen.findByText("Bağlantı kurulamadı")).toBeInTheDocument();
  });

  it("asks before ending the pass, also where it cannot be added", async () => {
    onDevice(windows);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    renderCard({ issued: true });

    fireEvent.click(screen.getByRole("button", { name: "Kartı iptal et" }));
    const dialog = screen.getByRole("alertdialog", { name: "Apple Cüzdan kartı iptal edilsin mi?" });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kartı iptal et" }));

    expect(await screen.findByText("Kart iptal edildi.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/account/skypass/wallet/apple", expect.objectContaining({ method: "DELETE" }));
    expect(screen.queryByText(/Kart etkin/)).not.toBeInTheDocument();
    // Neither button is left here, so the focus stays in the section.
    await waitFor(() => expect(screen.getByRole("region", { name: "Apple Cüzdan" })).toHaveFocus());
    expect(sudo.ensureSudo).not.toHaveBeenCalled();
  });

  it("keeps the pass shown as active when ending it fails", async () => {
    fetchMock.mockResolvedValue(problem({ title: "Kart iptal edilemedi", detail: "Biraz sonra yeniden dene." }, 503));
    renderCard({ issued: true });

    fireEvent.click(screen.getByRole("button", { name: "Kartı iptal et" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Kartı iptal et" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Kart iptal edilemedi");
    expect(screen.getByText("Kart etkin.")).toBeInTheDocument();
  });
});

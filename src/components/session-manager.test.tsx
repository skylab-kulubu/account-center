import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lastSeen, SessionManager } from "@/components/session-manager";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

const currentSession = {
  reference: null,
  startedAt: "2026-09-20T08:00:00.000Z",
  lastAccessAt: "2026-09-20T10:00:00.000Z",
  expiresAt: "2026-09-20T16:00:00.000Z",
  browser: "Chrome/140.0",
  current: true,
  device: {
    name: "MacBook",
    operatingSystem: "macOS",
    operatingSystemVersion: "15.6",
    mobile: false,
  },
};

const otherReference = "o".repeat(43);
const otherSession = {
  reference: otherReference,
  startedAt: "2026-09-19T08:00:00.000Z",
  lastAccessAt: "2026-09-19T10:00:00.000Z",
  expiresAt: "2026-09-20T16:00:00.000Z",
  browser: "Mobile Safari/26.0",
  current: false,
  device: {
    name: "iPhone",
    operatingSystem: "iOS",
    operatingSystemVersion: "26.0",
    mobile: true,
  },
};

/** SkyApp's offline session: no browser of its own, and an end Keycloak counts from its start. */
const appReference = "a".repeat(43);
const appSession = {
  ...otherSession,
  reference: appReference,
  startedAt: "2026-08-01T08:00:00.000Z",
  expiresAt: "2026-08-31T08:00:00.000Z",
  app: "SkyApp",
  browser: null,
};

function json(value: unknown, status = 200) {
  return Response.json(value, { status });
}

function sessionsResponse(sessions: unknown[] = [currentSession, otherSession]) {
  return json({ sessions, csrfToken: "session-bound-csrf" });
}

/** Opens a device's details and asks to sign it out. */
async function askSignOut(name = "iPhone") {
  const row = await screen.findByRole("button", { name });
  fireEvent.click(row);
  fireEvent.click(within(await screen.findByRole("dialog", { name })).getByRole("button", { name: "Bu cihazdan çıkış yap" }));
  return row;
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

describe("SessionManager", () => {
  it("lists each device with one line, keeps the rest in its details and never signs this one out", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse());

    render(<SessionManager />);

    const mac = await screen.findByRole("button", { name: "MacBook" });
    expect(mac).toHaveAccessibleDescription("Chrome · Bu cihaz");
    const phone = screen.getByRole("button", { name: "iPhone" });
    expect(phone).toHaveAccessibleDescription(/^Safari · 19 Eylül/);

    fireEvent.click(mac);
    const own = await screen.findByRole("dialog", { name: "MacBook" });
    expect(own).toHaveTextContent("macOS 15.6");
    expect(own).toHaveTextContent("Chrome 140.0");
    expect(within(own).queryByRole("button", { name: "Bu cihazdan çıkış yap" })).not.toBeInTheDocument();
    fireEvent.click(within(own).getByRole("button", { name: "Kapat" }));
    await waitFor(() => expect(mac).toHaveFocus());

    fireEvent.click(phone);
    const other = await screen.findByRole("dialog", { name: "iPhone" });
    expect(other).toHaveTextContent("iOS 26.0");
    expect(within(other).getByRole("button", { name: "Bu cihazdan çıkış yap" })).toBeEnabled();
    expect(document.body.textContent).not.toContain(otherReference);
  });

  it("names SkyApp on its session and signs it out like any other", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse([currentSession, appSession]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(sessionsResponse([currentSession]));
    render(<SessionManager />);

    const phone = await screen.findByRole("button", { name: "iPhone" });
    expect(phone).toHaveAccessibleDescription(/^SkyApp · 19 Eylül/);
    expect(screen.getByRole("button", { name: "Diğer cihazlardan çıkış yap" })).toBeEnabled();

    fireEvent.click(phone);
    const details = await screen.findByRole("dialog", { name: "iPhone" });
    expect(details).toHaveTextContent("UygulamaSkyApp");
    // The offline session lives on while it is used: the end Keycloak reports is not its end
    expect(details).not.toHaveTextContent("Bitiş");
    fireEvent.click(within(details).getByRole("button", { name: "Bu cihazdan çıkış yap" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Çıkış yap" })).getByRole("button", { name: "Çıkış yap" }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(
      `/api/account/sessions/${appReference}`,
      expect.objectContaining({ method: "DELETE" }),
    ));
  });

  it("names both the app and the browser when they share a session", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse([{ ...currentSession, app: "SkyApp" }]));
    render(<SessionManager />);

    expect(await screen.findByRole("button", { name: "MacBook" }))
      .toHaveAccessibleDescription("SkyApp · Chrome · Bu cihaz");
    expect(screen.queryByRole("button", { name: "Diğer cihazlardan çıkış yap" })).not.toBeInTheDocument();
  });

  it("says when a device was last used as shortly as it can", () => {
    const now = new Date("2026-12-15T09:00:00.000Z");
    expect(lastSeen("2026-12-15T06:40:00.000Z", now)).toBe("Bugün 09:40");
    expect(lastSeen("2026-12-14T18:00:00.000Z", now)).toBe("14 Aralık");
    expect(lastSeen("2025-12-14T18:00:00.000Z", now)).toBe("14 Aralık 2025");
  });

  it("confirms and idempotently revokes one opaque session reference", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(sessionsResponse([currentSession]));
    render(<SessionManager />);

    await askSignOut();
    const dialog = screen.getByRole("alertdialog", { name: "Çıkış yap" });
    expect(within(dialog).getByText("iPhone")).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(
      `/api/account/sessions/${encodeURIComponent(otherReference)}`,
      {
        method: "DELETE",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "x-csrf-token": "session-bound-csrf" },
      },
    ));
    const success = (await screen.findByText("Çıkış yapıldı.")).closest<HTMLElement>("[role='status']")!;
    await waitFor(() => expect(screen.queryByRole("button", { name: "iPhone" })).not.toBeInTheDocument());
    await waitFor(() => expect(success).toHaveFocus());
  });

  it("requires confirmation before revoking every other session", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(sessionsResponse([currentSession]));
    render(<SessionManager />);

    fireEvent.click(await screen.findByRole("button", { name: "Diğer cihazlardan çıkış yap" }));
    const dialog = screen.getByRole("alertdialog", { name: "Diğer cihazlardan çıkış yap" });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Diğer cihazlardan çıkış yap" }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(
      "/api/account/sessions",
      expect.objectContaining({ method: "DELETE" }),
    ));
    const success = (await screen.findByText("Diğer cihazlardan çıkış yapıldı.")).closest("[role='status']");
    await waitFor(() => expect(success).toHaveFocus());
    // No other device is left, so there is nothing to offer
    await waitFor(() => expect(screen.queryByRole("button", { name: "Diğer cihazlardan çıkış yap" })).not.toBeInTheDocument());
  });

  it.each([
    { label: "SkyApp has a row, as when the page is open inside it", sessions: [currentSession, appSession], said: true },
    { label: "SkyApp shares this browser's session", sessions: [{ ...currentSession, app: "SkyApp" }, otherSession], said: true },
    { label: "SkyApp is not listed", sessions: [currentSession, otherSession], said: false },
  ])("tells before signing out everywhere whether SkyApp goes too: $label", async ({ sessions, said }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse(sessions));
    render(<SessionManager />);

    fireEvent.click(await screen.findByRole("button", { name: "Diğer cihazlardan çıkış yap" }));
    const dialog = screen.getByRole("alertdialog", { name: "Diğer cihazlardan çıkış yap" });
    if (said) expect(dialog).toHaveAccessibleDescription("SkyApp’ten de çıkış yapılır.");
    else expect(dialog).not.toHaveTextContent("SkyApp");
  });

  it("starts on Vazgeç and restores trigger focus after keyboard cancellation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse());
    render(<SessionManager />);

    const trigger = await askSignOut();
    const dialog = screen.getByRole("alertdialog", { name: "Çıkış yap" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Vazgeç" })).toHaveFocus());

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it.each([
    { label: "zero", sessions: [otherSession] },
    {
      label: "multiple",
      sessions: [{ ...currentSession }, { ...currentSession, browser: "Firefox/142.0" }],
    },
  ])("fails closed when a non-empty browser payload has $label current sessions", async ({ sessions }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse(sessions));
    render(<SessionManager />);

    expect(await screen.findByText("Cihazlar yüklenemedi")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iPhone" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Diğer cihazlardan çıkış yap" })).not.toBeInTheDocument();
  });

  it("keeps an empty state and a retryable upstream-unavailable state usable", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({
        title: "Hesap bilgileri yüklenemedi",
        detail: "Biraz sonra yeniden dene.",
      }, 503))
      .mockResolvedValueOnce(sessionsResponse([]));
    render(<SessionManager />);

    expect(await screen.findByText("Hesap bilgileri yüklenemedi")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));

    expect(await screen.findByText("Oturum açık cihaz yok")).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves the visible list when an upstream revoke is unavailable", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockResolvedValueOnce(json({
        title: "Çıkış yapılamadı",
        detail: "Biraz sonra yeniden dene.",
      }, 503));
    render(<SessionManager />);

    await askSignOut();
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));

    // The refusal is said where it was asked, and the dialog stays until the person leaves it.
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Çıkış yapılamadı Biraz sonra yeniden dene.");
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Vazgeç" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "iPhone", hidden: true })).toBeInTheDocument();
  });

  it("tells a network failure inside the dialog too", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockRejectedValueOnce(new TypeError("offline"));
    render(<SessionManager />);

    await askSignOut();
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Çıkış yapılamadı");
  });

  it("points at the list when the server does not answer", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockReturnValueOnce(new Promise(() => undefined));
    render(<SessionManager />);

    await askSignOut();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));
    act(() => vi.advanceTimersByTime(25_000));

    expect(within(dialog).getByRole("status")).toHaveTextContent("Yanıt gelmedi. Sonucu listeden kontrol et.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Vazgeç" }));
    vi.useRealTimers();
    expect(await screen.findByRole("button", { name: "iPhone" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Diğer cihazlardan çıkış yap" })).toBeDisabled();
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionManager } from "@/components/session-manager";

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

function json(value: unknown, status = 200) {
  return Response.json(value, { status });
}

function sessionsResponse(sessions = [currentSession, otherSession]) {
  return json({ sessions, csrfToken: "session-bound-csrf" });
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
});

describe("SessionManager", () => {
  it("shows safe device details and exposes revoke only for another session", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse());

    const { container } = render(<SessionManager />);

    expect(await screen.findByText("MacBook · macOS · 15.6")).toBeInTheDocument();
    expect(screen.getByText("iPhone · iOS · 26.0")).toBeInTheDocument();
    expect(screen.getByText("Bu cihaz")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Çıkış yap" })).toHaveLength(1);
    expect(container.textContent).not.toContain(otherReference);
  });

  it("confirms and idempotently revokes one opaque session reference", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(sessionsResponse([currentSession]));
    render(<SessionManager />);

    fireEvent.click(await screen.findByRole("button", { name: "Çıkış yap" }));
    const dialog = screen.getByRole("alertdialog", { name: "Çıkış yap" });
    expect(within(dialog).getByText("iPhone · iOS · 26.0")).toBeVisible();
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
    const success = await screen.findByText("Çıkış yapıldı.");
    expect(success).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("iPhone · iOS · 26.0")).not.toBeInTheDocument());
    await waitFor(() => expect(success).toHaveFocus());
  });

  it("requires confirmation before revoking every other session", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(sessionsResponse([currentSession]));
    render(<SessionManager />);

    const trigger = await screen.findByRole("button", { name: "Diğer cihazlardan çıkış yap" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("alertdialog", { name: "Diğer cihazlardan çıkış yap" });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Diğer cihazlardan çıkış yap" }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(
      "/api/account/sessions",
      expect.objectContaining({ method: "DELETE" }),
    ));
    expect(await screen.findByText("Diğer cihazlardan çıkış yapıldı.")).toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-disabled", "true");
  });

  it("starts on Vazgeç and restores trigger focus after keyboard cancellation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(sessionsResponse());
    render(<SessionManager />);

    const trigger = await screen.findByRole("button", { name: "Çıkış yap" });
    trigger.focus();
    fireEvent.click(trigger);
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
    expect(screen.queryByRole("button", { name: "Çıkış yap" })).not.toBeInTheDocument();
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

    fireEvent.click(await screen.findByRole("button", { name: "Çıkış yap" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));

    // The refusal is said where it was asked, and the dialog stays until the person leaves it.
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Çıkış yapılamadı Biraz sonra yeniden dene.");
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Vazgeç" })).toHaveFocus());
    expect(screen.getByText("iPhone · iOS · 26.0", { selector: ".session-card strong" })).toBeInTheDocument();
  });

  it("tells a network failure inside the dialog too", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockRejectedValueOnce(new TypeError("offline"));
    render(<SessionManager />);

    fireEvent.click(await screen.findByRole("button", { name: "Çıkış yap" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Çıkış yapılamadı");
  });

  it("points at the list when the server does not answer", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionsResponse())
      .mockReturnValueOnce(new Promise(() => undefined));
    render(<SessionManager />);

    fireEvent.click(await screen.findByRole("button", { name: "Çıkış yap" }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Çıkış yap" }));
    act(() => vi.advanceTimersByTime(25_000));

    expect(within(dialog).getByRole("status")).toHaveTextContent("Yanıt gelmedi. Sonucu listeden kontrol et.");
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudentCardRow } from "@/components/student-card-row";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});

function renderRow(initialLinked = true) {
  return render(<ul><StudentCardRow initialLinked={initialLinked} csrfToken="session-bound-csrf" /></ul>);
}

/** The row opens the card's dialog, and the removal in it asks again. */
async function askRemoval() {
  fireEvent.click(screen.getByRole("button", { name: "Öğrenci kartı" }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Öğrenci kartı" })).getByRole("button", { name: "Kartı kaldır" }));
  return screen.findByRole("alertdialog", { name: "Kart kaldırılsın mı?" });
}

describe("StudentCardRow", () => {
  it("offers no removal while no card is bound", () => {
    renderRow(false);
    expect(screen.getByText(/^Bağlı değil\./)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks first, then removes the card with DELETE", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ profile: { studentCardLinked: false } }), { status: 200 }));
    renderRow();

    const dialog = await askRemoval();
    expect(dialog).toHaveTextContent("çip numarası silinir");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Kartı kaldır" }));

    expect((await screen.findByText("Kart kaldırıldı.")).closest("[role='status']")).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/account/club-profile/student-card", expect.objectContaining({
      method: "DELETE",
      credentials: "same-origin",
      headers: { "x-csrf-token": "session-bound-csrf" },
    }));
    expect(screen.getByText(/^Bağlı değil\./)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("does nothing when the question is cancelled", async () => {
    renderRow();
    fireEvent.click(within(await askRemoval()).getByRole("button", { name: /Vazgeç/ }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Bağlı")).toBeInTheDocument();
  });

  it("keeps the card shown as bound when the removal fails", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ title: "Kulüp profili yüklenemedi" }), { status: 503 }));
    renderRow();
    fireEvent.click(within(await askRemoval()).getByRole("button", { name: "Kartı kaldır" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Kulüp profili yüklenemedi");
    expect(screen.getByText("Bağlı")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Öğrenci kartı" })).toBeInTheDocument();
  });

  it("says the request still runs when the server does not answer", async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    renderRow();
    const dialog = await askRemoval();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Kartı kaldır" }));
    act(() => vi.advanceTimersByTime(25_000));

    expect(within(screen.getByRole("alertdialog")).getByRole("status")).toHaveTextContent("Yanıt gecikti; istek sürüyor.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Vazgeç" }));
    vi.useRealTimers();
    expect(await screen.findByRole("button", { name: "Öğrenci kartı" })).toBeDisabled();
  });

  it("links to login when the session has ended", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ title: "Oturumun sona erdi" }), { status: 401 }));
    renderRow();
    fireEvent.click(within(await askRemoval()).getByRole("button", { name: "Kartı kaldır" }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute("href", "/login?returnTo=%2Fclub-profile");
  });
});

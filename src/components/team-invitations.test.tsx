import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeTeamInvitations, TeamInvitations } from "@/components/team-invitations";
import { TeamInvitationDecline } from "@/components/team-invitation-decline";

const navigation = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

const web = { id: "0b2f6a51-6c0e-4d6a-9d0c-7f3f1f0a1b2c", teamName: "WEBLAB", inviterName: "Ada Lovelace", expiresAt: "2027-01-06T20:59:59Z" };
const game = { id: "1b2f6a51-6c0e-4d6a-9d0c-7f3f1f0a1b2c", teamName: "GAMELAB", inviterName: "", expiresAt: "2027-01-06T21:00:00Z" };
const key = "k".repeat(43);

let fetch: ReturnType<typeof vi.fn>;

const done = () => new Response(null, { status: 204 });
const problem = (status: number, code: string) =>
  new Response(JSON.stringify({ status, code }), { status, headers: { "content-type": "application/problem+json" } });

beforeEach(() => {
  navigation.replace.mockReset();
  navigation.refresh.mockReset();
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("Ekip davetleri", () => {
  const show = (initial = [web, game]) => render(<TeamInvitations csrfToken="csrf-proof" initial={initial} />);
  const rowOf = (name: string) => within(screen.getByText(name).closest("li")!);

  it("lists the Team, who invited and the last day in Istanbul, and names the Team on each button", () => {
    show();
    expect(rowOf("WEBLAB").getByText(/Davet eden: Ada Lovelace/)).toHaveTextContent("Son gün: 06.01.2027");
    expect(rowOf("GAMELAB").queryByText(/Davet eden/)).toBeNull();
    expect(rowOf("GAMELAB").getByText("Son gün: 07.01.2027")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Katıl: WEBLAB" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reddet: GAMELAB" })).toBeInTheDocument();
  });

  it("joins once however often it is pressed, says so in the row, moves the focus there and refreshes", async () => {
    let answer!: (response: Response) => void;
    fetch.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    show();
    const join = screen.getByRole("button", { name: "Katıl: WEBLAB" });
    fireEvent.click(join);
    fireEvent.click(join);
    fireEvent.click(screen.getByRole("button", { name: "Reddet: WEBLAB" }));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `/api/account/invitations/${web.id}/accept`,
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "x-csrf-token": "csrf-proof" }) }),
    );
    expect(screen.getByRole("button", { name: "Katılıyorsun" })).toHaveAttribute("aria-disabled", "true");

    answer(done());
    const joined = await screen.findByText("Ekibe katıldın.");
    expect(joined).toHaveFocus();
    expect(rowOf("WEBLAB").getByRole("link", { name: "Yetkilerin" })).toHaveAttribute("href", "/permissions");
    expect(rowOf("WEBLAB").queryByRole("button")).toBeNull();
    expect(rowOf("GAMELAB").getAllByRole("button")).toHaveLength(2);
    expect(navigation.refresh).toHaveBeenCalledTimes(1);
  });

  it("declines and refreshes the pages the browser kept", async () => {
    fetch.mockResolvedValue(done());
    show();
    fireEvent.click(screen.getByRole("button", { name: "Reddet: GAMELAB" }));
    expect(await screen.findByText("Davet reddedildi.")).toHaveFocus();
    expect(fetch.mock.calls[0]![0]).toBe(`/api/account/invitations/${game.id}/decline`);
    expect(navigation.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    [410, "team_invitation_expired", "Bu davetin süresi doldu."],
    [410, "team_invitation_void", "Bu davet artık geçerli değil."],
    [404, "team_invitation_not_found", "Bu davet artık geçerli değil."],
  ])("ends the row on %i %s", async (status, code, text) => {
    fetch.mockResolvedValue(problem(status, code));
    show([web]);
    fireEvent.click(screen.getByRole("button", { name: "Katıl: WEBLAB" }));
    expect(await screen.findByText(text)).toHaveFocus();
    expect(screen.queryByRole("button")).toBeNull();
    expect(navigation.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["team_invitation_group_limit", "Çok fazla grubun üyesisin. Önce birinden ayrılman gerekiyor."],
    ["team_invitation_team_blocked", "Bu ekibe şu an katılamıyorsun. Ekip liderine yaz."],
  ])("says what %s needs and keeps the buttons", async (code, text) => {
    fetch.mockResolvedValue(problem(409, code));
    show([web]);
    fireEvent.click(screen.getByRole("button", { name: "Katıl: WEBLAB" }));
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(navigation.refresh).not.toHaveBeenCalled();
  });

  it("keeps the buttons when the answer may come later, and tries again", async () => {
    fetch.mockResolvedValueOnce(problem(503, "team_invitation_core_unavailable")).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(done());
    show([web]);
    fireEvent.click(screen.getByRole("button", { name: "Katıl: WEBLAB" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Katılamadın. Biraz sonra yeniden dene.");
    fireEvent.click(screen.getByRole("button", { name: "Reddet: WEBLAB" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Davet reddedilemedi. Biraz sonra yeniden dene."));
    fireEvent.click(screen.getByRole("button", { name: "Katıl: WEBLAB" }));
    expect(await screen.findByText("Ekibe katıldın.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes back to the login with this page as the way back when the session has ended", async () => {
    fetch.mockResolvedValue(problem(401, "authentication_required"));
    show([web]);
    fireEvent.click(screen.getByRole("button", { name: "Katıl: WEBLAB" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?returnTo=%2Fdavetler"));
  });

  it("without one says why an invitation may be missing and links the addresses", () => {
    show([]);
    expect(screen.getByText("Bekleyen davetin yok")).toBeInTheDocument();
    expect(screen.getByText("Davet başka bir adresine geldiyse onu kişisel e-postan olarak ekle.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "E-posta adreslerin" })).toHaveAttribute("href", "/email");
  });
});

describe("the overview's invitations notice", () => {
  const answered = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("links the page while an invitation waits", async () => {
    fetch.mockResolvedValue(answered({ waiting: 2 }));
    render(<HomeTeamInvitations />);
    expect(await screen.findByText("2 ekip davetin var.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Davetleri gör" })).toHaveAttribute("href", "/davetler");
  });

  it.each([
    ["none", () => Promise.resolve(answered({ waiting: 0 }))],
    ["an unknown answer", () => Promise.resolve(answered({ waiting: "2" }))],
    ["a failure", () => Promise.resolve(answered({}, 503))],
    ["no answer", () => Promise.reject(new Error("offline"))],
  ])("shows nothing on %s", async (_, answer) => {
    fetch.mockImplementation(answer);
    const { container } = render(<HomeTeamInvitations />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the mail's decline page", () => {
  const open = (hash: string) => {
    window.history.replaceState(null, "", `/davet/reddet${hash}`);
    return render(<TeamInvitationDecline />);
  };

  it("sends nothing when it opens; the button declines once and takes the key out of the address", async () => {
    let answer!: (response: Response) => void;
    fetch.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open(`#t=${key}`);
    const button = screen.getByRole("button", { name: "Daveti reddet" });
    expect(fetch).not.toHaveBeenCalled();

    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/invitations/decline", expect.objectContaining({
      method: "POST",
      referrerPolicy: "no-referrer",
      body: JSON.stringify({ token: key }),
    }));

    answer(done());
    expect(await screen.findByRole("heading", { level: 1, name: "Davet reddedildi" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(window.location.href).not.toContain(key);
  });

  it("keeps the key and the button after a failure, and says declined on a 204 alone", async () => {
    fetch
      .mockResolvedValueOnce(problem(503, "temporarily_unavailable"))
      .mockResolvedValueOnce(problem(429, "too_many_requests"))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(done());
    open(`#t=${key}`);
    fireEvent.click(screen.getByRole("button", { name: "Daveti reddet" }));
    expect(await screen.findByText("Davet reddedilemedi. Biraz sonra yeniden dene.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Daveti reddet" }));
    expect(await screen.findByText("Çok fazla deneme oldu. Bir dakika sonra yeniden dene.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Daveti reddet" }));
    expect(await screen.findByText("Davet reddedilemedi. Biraz sonra yeniden dene.")).toBeInTheDocument();
    expect(screen.queryByText("Davet reddedildi")).toBeNull();
    expect(window.location.hash).toBe(`#t=${key}`);
    fireEvent.click(screen.getByRole("button", { name: "Daveti reddet" }));
    expect(await screen.findByRole("heading", { name: "Davet reddedildi" })).toBeInTheDocument();
  });

  it.each(["", "#t=", "#t=short", `#x=${key}`])("asks for the mail's link again without a key (%s)", (hash) => {
    open(hash);
    expect(screen.getByRole("heading", { level: 1, name: "Bağlantı eksik" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

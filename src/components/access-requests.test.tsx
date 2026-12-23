import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { AccessRequests } from "@/components/access-requests";
import type { AccessRequest, AccessRequestTarget } from "@/lib/access-requests";
import { reloadPage } from "@/lib/reload-page";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
vi.mock("@/lib/reload-page", () => ({ reloadPage: vi.fn() }));

const route = "/api/account/access-requests";
const team = (name: string, more: Partial<AccessRequestTarget> = {}): AccessRequestTarget =>
  ({ groupId: `id-${name}`, name, depth: 0, state: "requestable", requestableFrom: null, ...more });
const request = (teamName: string, more: Partial<AccessRequest> = {}): AccessRequest => ({
  id: `id-${teamName}`,
  teamName,
  justification: "",
  status: "pending",
  createdAt: "2026-12-23T09:00:00Z",
  expiresAt: "2027-01-06T20:59:59Z",
  ...more,
});

const targets = [
  team("ARGE", { state: "member" }),
  team("WEBLAB", { depth: 1 }),
  team("GAMELAB", { depth: 1, state: "pending" }),
  team("MOBILAB", { requestableFrom: "2027-01-22T10:00:00Z" }),
];

let fetch: ReturnType<typeof vi.fn>;
/** What the list answers now; a change is whatever the test queues on `change`. */
let served: { status: number; body: unknown };
let change: Mock<(path: string, init: RequestInit) => Promise<Response>>;

const serve = (requests: AccessRequest[], teams = targets, person = "ada") => {
  served = { status: 200, body: { targets: teams, requests, person, csrfToken: "csrf-proof" } };
};
const problem = (status: number, code: string, detail: string) =>
  new Response(JSON.stringify({ status, code, detail }), { status, headers: { "content-type": "application/problem+json" } });
const reads = () => fetch.mock.calls.filter(([, init]) => init.method === undefined).length;

beforeEach(() => {
  navigation.replace.mockReset();
  vi.mocked(reloadPage).mockReset();
  window.sessionStorage.clear();
  change = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  fetch = vi.fn((path: string, init: RequestInit) =>
    init.method === undefined ? Promise.resolve(new Response(JSON.stringify(served.body), { status: served.status })) : change(path, init));
  vi.stubGlobal("fetch", fetch);
  serve([]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openList = async () => {
  render(<AccessRequests />);
  fireEvent.click(await screen.findByRole("button", { name: "Ekibe katıl" }));
  return within(await screen.findByRole("dialog", { name: "Ekibe katıl" }));
};
const openForm = async () => {
  fireEvent.click((await openList()).getByRole("button", { name: "WEBLAB" }));
  return within(await screen.findByRole("dialog", { name: "WEBLAB" }));
};

describe("Ekibe katıl", () => {
  it("lists the Teams, and only one that takes a request now can be chosen", async () => {
    const dialog = await openList();
    const rows = dialog.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "ARGEÜyesin", "WEBLAB", "GAMELABTalep bekliyor", "MOBILABYeniden talep için: 22.01.2027",
    ]);
    expect(within(dialog.getByRole("list")).getAllByRole("button").map((button) => button.textContent)).toEqual(["WEBLAB"]);
  });

  it("sends the request once, says so, moves the focus there and reads the list again", async () => {
    const dialog = await openForm();
    const box = dialog.getByRole("textbox");
    expect(box).toHaveAttribute("maxlength", "500");
    fireEvent.change(box, { target: { value: "  React yazıyorum.  " } });
    serve([request("WEBLAB")]);
    const button = dialog.getByRole("button", { name: "Katılmak istiyorum" });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(screen.getByText("Talebin gönderildi: WEBLAB").closest("[role='status']")).toHaveFocus());
    expect(change).toHaveBeenCalledExactlyOnceWith(route, expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ "x-csrf-token": "csrf-proof" }),
      body: JSON.stringify({ groupId: "id-WEBLAB", justification: "React yazıyorum." }),
    }));
    expect(await screen.findByRole("button", { name: "WEBLAB Bekliyor" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("needs no justification, and goes back to the Team it came from", async () => {
    let dialog = await openForm();
    fireEvent.click(dialog.getByRole("button", { name: "Geri" }));
    dialog = within(await screen.findByRole("dialog", { name: "Ekibe katıl" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "WEBLAB" })).toHaveFocus());
    fireEvent.click(dialog.getByRole("button", { name: "WEBLAB" }));
    fireEvent.click(await screen.findByRole("button", { name: "Katılmak istiyorum" }));
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(change.mock.calls[0]![1].body).toBe(JSON.stringify({ groupId: "id-WEBLAB" }));
  });

  it("keeps what was written on the way back to the Teams, and starts empty when opened again", async () => {
    let dialog = await openForm();
    expect(dialog.getByRole("textbox")).toHaveAccessibleDescription(/kulüp kurulları ve sistem yöneticileri görür\. Talep sonuçlanınca silinir\./);
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Merhaba" } });
    fireEvent.click(dialog.getByRole("button", { name: "Geri" }));
    fireEvent.click(await screen.findByRole("button", { name: "WEBLAB" }));
    dialog = within(await screen.findByRole("dialog", { name: "WEBLAB" }));
    expect(dialog.getByRole("textbox")).toHaveValue("Merhaba");
    fireEvent.keyDown(dialog.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Ekibe katıl" }));
    fireEvent.click(await screen.findByRole("button", { name: "WEBLAB" }));
    expect(await screen.findByRole("textbox")).toHaveValue("");
  });

  it.each([
    [409, "access_request_open", "Bu ekibe gönderdiğin talep bekliyor.", 2],
    [429, "access_request_cooldown", "Bu ekibe 30 gün içinde yeniden talep gönderemezsin.", 2],
    [429, "access_request_limit", "Bekleyen 3 talebin var. Yenisi için birini geri çek.", 2],
    [503, "access_request_core_unavailable", "Biraz sonra yeniden dene.", 1],
  ])("on %i %s says why, keeps what was written, and reads the list again when it is behind", async (status, code, detail, readsAfter) => {
    change.mockResolvedValue(problem(status, code, detail));
    const dialog = await openForm();
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Merhaba" } });
    fireEvent.click(dialog.getByRole("button", { name: "Katılmak istiyorum" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(`Talep gönderilemedi. ${detail}`);
    await waitFor(() => expect(dialog.getByRole("button", { name: "Katılmak istiyorum" })).toBeEnabled());
    expect(dialog.getByRole("textbox")).toHaveValue("Merhaba");
    expect(reads()).toBe(readsAfter);
  });

  it("goes to the login with this page as the way back when the session has ended", async () => {
    change.mockResolvedValue(problem(401, "authentication_required", ""));
    fireEvent.click((await openForm()).getByRole("button", { name: "Katılmak istiyorum" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?returnTo=%2Fpermissions"));
  });
});

describe("a form left by a session that ended", () => {
  const kept = () => window.sessionStorage.length;
  /** Writes in the form; the page is then gone, and its successor is drawn by `render` again. */
  const write = async (text = "React yazıyorum.") => {
    const dialog = await openForm();
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: text } });
    return dialog;
  };
  const sectionShown = () => screen.findByRole("button", { name: "Ekibe katıl", hidden: true });

  it("opens again as it was after the login, sends nothing by itself, and is forgotten once sent", async () => {
    change.mockResolvedValueOnce(problem(401, "authentication_required", ""));
    fireEvent.click((await write()).getByRole("button", { name: "Katılmak istiyorum" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?returnTo=%2Fpermissions"));
    cleanup();

    render(<AccessRequests />);
    const dialog = within(await screen.findByRole("dialog", { name: "WEBLAB" }));
    expect(dialog.getByRole("textbox")).toHaveValue("React yazıyorum.");
    expect(change).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.getByRole("button", { name: "Katılmak istiyorum" }));
    expect(await screen.findByText("Talebin gönderildi: WEBLAB")).toBeInTheDocument();
    expect(change).toHaveBeenCalledTimes(2);
    expect(kept()).toBe(0);
  });

  it("is kept however the page is left, its time counted from then", async () => {
    await write();
    window.sessionStorage.clear();
    fireEvent(window, new Event("pagehide"));
    expect(kept()).toBe(1);
  });

  it("is empty for somebody else", async () => {
    await write();
    cleanup();
    serve([], targets, "deniz");
    render(<AccessRequests />);
    await sectionShown();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(kept()).toBe(0);
  });

  it("loads the page again when another tab signed somebody else in", async () => {
    const dialog = await write();
    change.mockResolvedValue(problem(403, "forbidden", ""));
    serve([], targets, "deniz");
    fireEvent.click(dialog.getByRole("button", { name: "Katılmak istiyorum" }));
    await waitFor(() => expect(reloadPage).toHaveBeenCalledOnce());
    expect(change).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(kept()).toBe(0);
  });

  it.each<[string, AccessRequestTarget[], string, boolean]>([
    ["waits for a decision", [team("WEBLAB", { state: "pending" })], "Bu ekibe katılma talebin zaten bekliyor.", false],
    ["has the person in it", [team("WEBLAB", { state: "member" })], "Bu ekibin zaten üyesisin.", false],
    ["denied the person lately", [team("WEBLAB", { requestableFrom: "2027-01-22T10:00:00Z" })], "Yeniden talep için: 22.01.2027", true],
    ["is not in the list", [], "Bu ekip artık katılma talebi almıyor.", true],
    ["has a state this page does not know", [team("WEBLAB", { state: "closed" as AccessRequestTarget["state"] })], "Bu ekip artık katılma talebi almıyor.", true],
  ])("does not open for a Team that %s, and says so", async (_, teams, sentence, showsText) => {
    await write();
    cleanup();
    serve([], [...teams, team("AILAB")]);
    render(<AccessRequests />);
    const notice = (await screen.findByText(sentence)).closest("[role='status']");
    expect(notice!.textContent!.includes("React yazıyorum.")).toBe(showsText);
    await waitFor(() => expect(notice).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(kept()).toBe(0);
  });

  it("gives the focus to 'Ekibe katıl' when the form that opened by itself is closed", async () => {
    await write();
    cleanup();
    render(<AccessRequests />);
    const dialog = within(await screen.findByRole("dialog", { name: "WEBLAB" }));
    fireEvent.keyDown(dialog.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Ekibe katıl" })).toHaveFocus());
    expect(kept()).toBe(0);
  });

  it("gives it to the page's heading when that row is gone", async () => {
    await write();
    cleanup();
    render(<main><h1>Yetkiler</h1><AccessRequests /></main>);
    const dialog = within(await screen.findByRole("dialog", { name: "WEBLAB" }));
    change.mockResolvedValue(problem(409, "access_request_target", "Bu ekip talep almıyor."));
    serve([request("AILAB")], []);
    fireEvent.click(dialog.getByRole("button", { name: "Katılmak istiyorum" }));
    await screen.findByText("Ekip taleplerim");
    await waitFor(() => expect(dialog.getByRole("textbox")).toBeEnabled());
    fireEvent.keyDown(dialog.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Yetkiler" })).toHaveFocus());
  });

  it("is forgotten when the person leaves with the browser's Back", async () => {
    await write();
    expect(kept()).toBe(1);
    fireEvent.popState(window);
    cleanup();
    expect(kept()).toBe(0);
  });

  it("waits while the list cannot be read", async () => {
    await write();
    cleanup();
    served = { status: 503, body: { detail: "Biraz sonra yeniden dene." } };
    render(<AccessRequests />);
    const again = await screen.findByRole("button", { name: "Yeniden dene" });
    expect(kept()).toBe(1);
    serve([]);
    fireEvent.click(again);
    expect(within(await screen.findByRole("dialog", { name: "WEBLAB" })).getByRole("textbox")).toHaveValue("React yazıyorum.");
  });

  it("is forgotten when the person closes it", async () => {
    const dialog = await write();
    expect(kept()).toBe(1);
    fireEvent.keyDown(dialog.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(kept()).toBe(0);
  });
});

describe("Ekip taleplerim", () => {
  it("shows each request with its day and state; only a waiting one opens", async () => {
    serve([
      request("WEBLAB"),
      request("GAMELAB", { status: "approved" }),
      request("MOBILAB", { status: "denied" }),
      request("AILAB", { status: "expired" }),
      request("SKYSEC", { status: "cancelled" }),
      request("AIRLAB", { status: "void" }),
    ]);
    render(<AccessRequests />);
    const section = within(await screen.findByRole("region", { name: "Ekip taleplerim" }));
    expect(section.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "WEBLABTalep: 23.12.2026Bekliyor",
      "GAMELABTalep: 23.12.2026Onaylandı",
      "MOBILABTalep: 23.12.2026Reddedildi",
      "AILABTalep: 23.12.2026Süresi doldu",
      "SKYSECTalep: 23.12.2026Geri çekildi",
      "AIRLABTalep: 23.12.2026Geçersiz",
      "Ekibe katıl",
    ]);
    expect(section.getAllByRole("button")).toHaveLength(2);
  });

  const openRequest = async () => {
    serve([request("WEBLAB", { justification: "React yazıyorum." })]);
    render(<AccessRequests />);
    fireEvent.click(await screen.findByRole("button", { name: "WEBLAB Bekliyor" }));
    return within(await screen.findByRole("dialog", { name: "WEBLAB" }));
  };

  it("takes a waiting request back", async () => {
    const dialog = await openRequest();
    expect(dialog.getByText("06.01.2027")).toBeInTheDocument();
    expect(dialog.getByText("React yazıyorum.")).toBeInTheDocument();
    serve([request("WEBLAB", { status: "cancelled" })]);
    fireEvent.click(dialog.getByRole("button", { name: "Talebi geri çek" }));
    expect(await screen.findByText("Talep geri çekildi: WEBLAB")).toBeInTheDocument();
    expect(change).toHaveBeenCalledExactlyOnceWith(`${route}/id-WEBLAB`, expect.objectContaining({ method: "DELETE" }));
    expect(await screen.findByText("Geri çekildi")).toBeInTheDocument();
  });

  it("shows the new state when the request was decided meanwhile", async () => {
    const dialog = await openRequest();
    change.mockResolvedValue(problem(409, "access_request_closed", "Bu talep artık beklemiyor."));
    serve([request("WEBLAB", { status: "approved" })]);
    fireEvent.click(dialog.getByRole("button", { name: "Talebi geri çek" }));
    expect(await screen.findByText("Bu talep artık beklemiyor.")).toBeInTheDocument();
    expect(await screen.findByText("Onaylandı")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open when it could not be taken back", async () => {
    const dialog = await openRequest();
    change.mockRejectedValue(new Error("offline"));
    fireEvent.click(dialog.getByRole("button", { name: "Talebi geri çek" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Talep geri çekilemedi. Biraz sonra yeniden dene.");
  });
});

describe("without a list", () => {
  it("shows nothing while core serves no access requests", async () => {
    served = { status: 404, body: { code: "access_request_not_found" } };
    const { container } = render(<AccessRequests />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it("says that it could not be read, and tries again", async () => {
    served = { status: 503, body: { detail: "Biraz sonra yeniden dene." } };
    render(<AccessRequests />);
    expect(await screen.findByText("Ekip talepleri yüklenemedi")).toBeInTheDocument();
    serve([]);
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    expect(await screen.findByRole("button", { name: "Ekibe katıl" })).toBeInTheDocument();
  });
});

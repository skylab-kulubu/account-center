import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommunicationPreferencesEditor } from "@/components/communication-preferences-editor";
import type { CommunicationPreferencesView } from "@/lib/communication-preferences";
import { parseCoreScreen } from "@/server/core/communication-preferences-client";

const ids = {
  weblab: "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d01",
  back: "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d03",
  airlab: "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d04",
  drone: "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d05",
  hidden: "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d06",
  robolab: "0b5c8a51-6f0e-4c1a-9d8e-1f2a3b4c5d07",
};

const view: CommunicationPreferencesView = parseCoreScreen(JSON.parse(
  readFileSync(resolve(process.cwd(), "tests/fixtures/core-communication-preferences.json"), "utf8"),
));

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": status === 200 ? "application/json" : "application/problem+json" },
  });
}

function sentBody(fetch: ReturnType<typeof vi.fn>, call = 0) {
  const [url, init] = fetch.mock.calls[call] as [string, RequestInit];
  expect(url).toBe("/api/account/communication-preferences");
  expect(init.method).toBe("PUT");
  expect(init.headers).toMatchObject({ "x-csrf-token": "csrf-proof", "content-type": "application/json" });
  return JSON.parse(init.body as string) as { items?: unknown[] };
}

function sentItems(fetch: ReturnType<typeof vi.fn>, call = 0) {
  return sentBody(fetch, call).items;
}

function renderEditor(focusCategory: string | null = null, initial = view) {
  return render(<CommunicationPreferencesEditor csrfToken="csrf-proof" focusCategory={focusCategory} initial={initial} />);
}

let fetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetch = vi.fn().mockImplementation(async () => respond({ preferences: view }));
  vi.stubGlobal("fetch", fetch);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const phoneOn = { explicit: null, enabled: true, origin: "default", from: null, effective: true } as const;
const phoneView: CommunicationPreferencesView = {
  ...view,
  account: { membership: phoneOn, security: phoneOn },
  teams: view.teams.map((team, index) => (index === 0 ? { ...team, workPhone: phoneOn } : team)),
};

describe("the phone switches", () => {
  it("are nowhere while core does not have them on", () => {
    renderEditor();
    expect(screen.queryByText("Telefon")).toBeNull();
    expect(screen.queryByText("Telefon bildirimleri")).toBeNull();
    expect(screen.queryByRole("table", { name: "Ekip çalışması tercihleri" })).toBeNull();
    expect(screen.getByRole("switch", { name: "WEBLAB · Ekip çalışması" })).toBeChecked();
  });

  it("show the account's two and a Telefon column on the team work, each on its own channel", async () => {
    const off = { ...phoneOn, explicit: false, enabled: false, origin: "explicit", effective: false } as const;
    fetch.mockImplementation(async () => respond({ preferences: { ...phoneView, partial: false, account: { ...phoneView.account!, membership: off } } }));
    renderEditor(null, phoneView);
    const section = screen.getByRole("region", { name: "Telefon bildirimleri" });
    expect(within(section).getAllByRole("switch").map((item) => item.getAttribute("aria-label")))
      .toEqual(["Üyelik ve yetki · Telefon", "Hesap güvenliği · Telefon"]);
    const work = screen.getByRole("table", { name: "Ekip çalışması tercihleri" });
    expect(within(work).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Ekip", "E-posta", "Telefon"]);

    fireEvent.click(screen.getByRole("switch", { name: "Üyelik ve yetki · Telefon" }));
    await screen.findByText("Üyelik ve yetki · Telefon kapatıldı.");
    expect(sentItems(fetch)).toEqual([{ category: "account:membership", channel: "push", enabled: false }]);
    expect(screen.getByRole("switch", { name: "Üyelik ve yetki · Telefon" })).not.toBeChecked();

    fireEvent.click(within(work).getByRole("switch", { name: "WEBLAB · Ekip çalışması · Telefon" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(sentItems(fetch, 1)).toEqual([{ category: `team:${ids.weblab}:calisma`, channel: "push", enabled: false }]);
    await screen.findByText("WEBLAB · Ekip çalışması · Telefon kapatıldı.");

    fireEvent.click(within(work).getByRole("switch", { name: "WEBLAB · Ekip çalışması · E-posta" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(sentItems(fetch, 2)).toEqual([{ category: `team:${ids.weblab}:calisma`, enabled: false }]);
    await screen.findByText("WEBLAB · Ekip çalışması · E-posta kapatıldı.");
  });

  it("keep the teams on the screen when core could not read them", async () => {
    const off = { ...phoneOn, explicit: false, enabled: false, origin: "explicit", effective: false } as const;
    fetch.mockImplementation(async () => respond({ preferences: { partial: true, account: { membership: phoneOn, security: off } } }));
    renderEditor(null, phoneView);
    fireEvent.click(screen.getByRole("switch", { name: "Hesap güvenliği · Telefon" }));
    await screen.findByText("Hesap güvenliği · Telefon kapatıldı.");
    expect(screen.getByRole("switch", { name: "Hesap güvenliği · Telefon" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "WEBLAB · Haberler" })).toBeChecked();
  });

  it("say that nothing goes while the phone's master switch is off, and turn it on there", async () => {
    fetch.mockImplementation(async () => respond({ preferences: phoneView }));
    const muted = { ...phoneOn, effective: false } as const;
    renderEditor(null, { ...phoneView, account: { membership: muted, security: muted } });
    expect(screen.getByText("Telefon bildirimlerin tümüyle kapalı; seçimlerin korunur.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "WEBLAB · Ekip çalışması · Telefon" })).toHaveAccessibleDescription(/tümüyle kapalı/);
    expect(screen.getByRole("switch", { name: "Hesap güvenliği · Telefon" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Telefon bildirimlerini aç" }));
    await screen.findByText("Telefon bildirimleri açıldı.");
    expect(sentItems(fetch)).toEqual([{ category: "all", channel: "push", enabled: true }]);
    expect(screen.queryByText("Telefon bildirimlerin tümüyle kapalı; seçimlerin korunur.")).toBeNull();
  });
});

describe("CommunicationPreferencesEditor", () => {
  it("shows the club row, the person's team tree and the followed teams in one labelled table", () => {
    renderEditor();

    const table = screen.getByRole("table", { name: "Duyuru ve haber e-postası tercihleri" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Kaynak", "Duyurular", "Haberler", "İşlem"]);
    for (const group of ["Ekiplerim", "Takip ettiğim ekipler"]) {
      expect(within(table).getByRole("rowheader", { name: group })).toBeInTheDocument();
    }
    // The club-wide row names itself; no group heading repeats it
    expect(within(table).getAllByRole("rowheader", { name: /^Kulüp geneli/ })).toHaveLength(1);
    // Everybody with an account, whether or not they paid the yearly membership
    expect(within(table).getByText("Kayıtlı herkese gidenler")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Kulüp geneli · Duyurular" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Kulüp geneli · Haberler" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "WEBLAB · Haberler" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Duyuru ve haber e-postaları" })).toBeChecked();
  });

  it("says “üst ekipten” where the value comes from a team above, and names it for screen readers", () => {
    renderEditor();

    const back = screen.getByRole("switch", { name: "BACK · Duyurular" });
    expect(back).toBeChecked();
    expect(back).toHaveAccessibleDescription("üst ekipten: WEBLAB");
    expect(screen.getByRole("switch", { name: "DRONE · Haberler" })).toHaveAccessibleDescription("üst ekipten: AIRLAB");
    expect(screen.getByRole("switch", { name: "BACK · Haberler" })).not.toHaveAccessibleDescription();
  });

  it("keeps the row actions out of the row header, so it reads as the team alone", () => {
    renderEditor();

    const reset = screen.getByRole("button", { name: "Varsayılana dön: BACK" });
    expect(reset.closest("th")).toBeNull();
    expect(reset.closest("td")).toHaveClass("preferences-row__action");
    expect(screen.getByRole("button", { name: "Takibi bırak: AIRLAB" }).closest("th")).toBeNull();
    const header = screen.getByRole("rowheader", { name: /^BACK/ });
    expect(header).not.toHaveTextContent(/Varsayılana dön/);
    expect(header).not.toHaveAccessibleName(/Varsayılana dön/);
  });

  it("writes one switch on its own category and shows core's answer", async () => {
    renderEditor();
    const live = document.querySelector(".preferences-feedback__live");
    // The polite live region is there before anything is said in it.
    expect(live).toHaveAttribute("role", "status");
    expect(live).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("switch", { name: "BACK · Duyurular" }));

    await screen.findByText("BACK · Duyurular kapatıldı.");
    expect(live).toHaveTextContent("BACK · Duyurular kapatıldı.");
    expect(live?.querySelector("[data-slot='notice']")).not.toHaveAttribute("role");
    expect(sentItems(fetch)).toEqual([{ category: `team:${ids.back}:duyuru`, enabled: false }]);
  });

  // Someone closed their address from a mail's link, then opened an account with it: core shows the
  // switch off whatever the person's choice and its origin are, and on once they turn it on.
  it.each([null, true])("shows a switch a closed address keeps back as off, and on once the person turns it on (explicit %s)", async (explicit) => {
    const closed = structuredClone(view);
    closed.club = { ...closed.club, duyuru: { ...closed.club.duyuru, explicit, enabled: false, origin: explicit ? "explicit" : "default", effective: false } };
    const opened = structuredClone(view);
    opened.club = { ...opened.club, duyuru: { ...opened.club.duyuru, explicit: true, enabled: true, origin: "explicit", effective: true } };
    fetch.mockResolvedValueOnce(respond({ preferences: opened }));
    renderEditor(null, closed);

    const club = screen.getByRole("switch", { name: "Kulüp geneli · Duyurular" });
    expect(club).not.toBeChecked();
    expect(club).not.toHaveAccessibleDescription();
    expect(screen.getByRole("switch", { name: "Duyuru ve haber e-postaları" })).toBeChecked();

    fireEvent.click(club);

    await screen.findByText("Kulüp geneli · Duyurular açıldı.");
    expect(sentItems(fetch)).toEqual([{ category: "club:duyuru", enabled: true }]);
    expect(screen.getByRole("switch", { name: "Kulüp geneli · Duyurular" })).toBeChecked();
  });

  it("keeps every choice under a closed master switch and says nothing goes", async () => {
    const off = structuredClone(view);
    off.master = { ...off.master, explicit: false, enabled: false, origin: "explicit", effective: false };
    fetch.mockResolvedValueOnce(respond({ preferences: off }));
    renderEditor();

    fireEvent.click(screen.getByRole("switch", { name: "Duyuru ve haber e-postaları" }));

    await screen.findByText(/Duyurular ve haberler kapalı/);
    expect(sentItems(fetch)).toEqual([{ category: "all", enabled: false }]);
    expect(screen.getByRole("switch", { name: "Duyuru ve haber e-postaları" })).not.toBeChecked();
    // The rows keep their own values; they are only dimmed.
    expect(screen.getByRole("switch", { name: "WEBLAB · Haberler" })).toBeChecked();
    expect(screen.getByRole("table").closest("[data-dimmed]")).not.toBeNull();
  });

  it("returns a row to its default by forgetting only its own choices", async () => {
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "Varsayılana dön: Kulüp geneli" }));

    await screen.findByText("Kulüp geneli varsayılana döndü.");
    expect(sentItems(fetch)).toEqual([{ category: "club:haber", enabled: null }]);
    // WEBLAB has no choice of its own, so it offers no reset.
    expect(screen.queryByRole("button", { name: "Varsayılana dön: WEBLAB" })).toBeNull();
  });

  it("unfollows a team by forgetting its choices, and a hidden team can only be removed", async () => {
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "Takibi bırak: AIRLAB" }));
    await screen.findByText("AIRLAB takip edilmiyor.");
    expect(sentItems(fetch)).toEqual([
      { category: `team:${ids.airlab}:duyuru`, enabled: null },
      { category: `team:${ids.airlab}:haber`, enabled: null },
    ]);

    expect(screen.getByRole("switch", { name: "Gizli ekip · Duyurular" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Kaldır: Gizli ekip" }));
    await screen.findByText("Gizli ekip kaldırıldı.");
    expect(sentItems(fetch, 1)).toEqual([
      { category: `team:${ids.hidden}:duyuru`, enabled: null },
      { category: `team:${ids.hidden}:haber`, enabled: null },
    ]);
  });

  it("follows a listed team with both kinds on", async () => {
    renderEditor();

    const input = screen.getByRole("combobox", { name: "Takip edilecek ekip" });
    expect(screen.queryByRole("button", { name: "Takip et" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Listeyi aç" }));
    fireEvent.click(await screen.findByRole("option", { name: /ROBOLAB/ }));
    expect(input).toHaveValue("ROBOLAB · Robotik Laboratuvarı");
    fireEvent.click(screen.getByRole("button", { name: "Takip et" }));

    await screen.findByText(/ROBOLAB takip ediliyor/);
    expect(sentItems(fetch)).toEqual([
      { category: `team:${ids.robolab}:duyuru`, enabled: true },
      { category: `team:${ids.robolab}:haber`, enabled: true },
    ]);
  });

  it("highlights the row a mail's link names", () => {
    renderEditor(`team:${ids.airlab}:duyuru`);

    expect(screen.getByText(/E-postandaki tercih: “AIRLAB · Duyurular”/)).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: /AIRLAB/ }).closest("tr")).toHaveAttribute("data-focused");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("turns a team's work e-mail off and on, one switch per team core gives one for", async () => {
    const off = structuredClone(view);
    off.teams[0]!.kinds = {
      ...off.teams[0]!.kinds,
      calisma: { explicit: false, enabled: false, origin: "explicit", from: null, effective: false },
    };
    fetch.mockResolvedValueOnce(respond({ preferences: off }));
    renderEditor();

    const section = screen.getByRole("region", { name: "Ekip çalışması" });
    expect(within(section).getAllByRole("switch")).toHaveLength(1);
    expect(section).toHaveTextContent("Görev e-postaları");
    const work = within(section).getByRole("switch", { name: "WEBLAB · Ekip çalışması" });
    expect(work).toBeChecked();

    fireEvent.click(work);
    await screen.findByText("WEBLAB · Ekip çalışması kapatıldı.");
    expect(sentItems(fetch)).toEqual([{ category: `team:${ids.weblab}:calisma`, enabled: false }]);
    expect(work).not.toBeChecked();

    fireEvent.click(work);
    await screen.findByText("WEBLAB · Ekip çalışması açıldı.");
    expect(sentItems(fetch, 1)).toEqual([{ category: `team:${ids.weblab}:calisma`, enabled: true }]);
    expect(work).toBeChecked();
  });

  it("keeps the team work switch out of the master switch's reach", () => {
    const off = structuredClone(view);
    off.master = { ...off.master, explicit: false, enabled: false, origin: "explicit", effective: false };
    renderEditor(null, off);

    const work = screen.getByRole("switch", { name: "WEBLAB · Ekip çalışması" });
    expect(work).toBeChecked();
    expect(work.closest("[data-dimmed]")).toBeNull();
  });

  it("has no team work section without a team or with a core that gives no switch", () => {
    renderEditor(null, { ...view, teams: [] });
    expect(screen.queryByText("Ekip çalışması")).toBeNull();
    cleanup();

    const older = structuredClone(view);
    older.teams[0]!.kinds = { duyuru: view.teams[0]!.kinds.duyuru, haber: view.teams[0]!.kinds.haber };
    renderEditor(null, older);
    expect(screen.queryByText("Ekip çalışması")).toBeNull();
    expect(screen.getByRole("switch", { name: "WEBLAB · Duyurular" })).toBeChecked();
  });

  it("highlights the team work switch a link names, not the team's News row", () => {
    renderEditor(`team:${ids.weblab}:calisma`);

    expect(screen.getByText("E-postandaki tercih: “WEBLAB · Ekip çalışması”")).toBeInTheDocument();
    expect(document.querySelector("tr[data-focused]")).toBeNull();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    cleanup();

    // A team whose work the person is no longer in: nothing to show first.
    renderEditor(`team:${ids.airlab}:calisma`);
    expect(screen.queryByText(/E-postandaki tercih/)).toBeNull();
  });

  it("shows core's refusal and keeps the switch as it was", async () => {
    fetch.mockResolvedValueOnce(respond({
      title: "Ekip bilgisi şu anda alınamıyor",
      detail: "Ekiplerin okunamadı; tercihlerin değişmedi. Biraz sonra yeniden dene.",
      status: 503,
    }, 503));
    renderEditor();

    fireEvent.click(screen.getByRole("switch", { name: "WEBLAB · Duyurular" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Ekip bilgisi şu anda alınamıyor");
    expect(screen.getByRole("switch", { name: "WEBLAB · Duyurular" })).toBeChecked();
    await waitFor(() => expect(document.activeElement).toHaveClass("preferences-feedback"));
  });

  it("offers a fresh login when core no longer accepts the session, back to the mail's row", async () => {
    fetch.mockResolvedValueOnce(respond({ title: "Yeniden giriş", detail: "x", status: 401 }, 401));
    renderEditor("club:haber");

    fireEvent.click(screen.getByRole("switch", { name: "WEBLAB · Duyurular" }));

    expect(await screen.findByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute(
      "href",
      `/login?returnTo=${encodeURIComponent("/communication-preferences?kanal=email&kategori=club%3Ahaber")}`,
    );
  });

  it("fails closed on an answer that is not a screen", async () => {
    fetch.mockResolvedValueOnce(respond({ preferences: { master: true } }));
    renderEditor();

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "WEBLAB · Duyurular" }));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("Tercih kaydedilemedi");
    expect(screen.getByRole("alert")).toHaveTextContent("Sayfayı yenile.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("Sunucu yanıtı");
  });

  it("has no open and click tracking switch, although core's screen still carries one", () => {
    renderEditor();

    expect(screen.queryByRole("switch", { name: /izleme/ })).toBeNull();
    expect(screen.queryByText("Postalarımın açılma ve tıklama bilgisi")).toBeNull();
    expect(screen.queryByRole("region", { name: /açılma ve tıklama/ })).toBeNull();
  });

  it("sends only items, never a tracking member", async () => {
    fetch.mockResolvedValueOnce(respond({ preferences: view }));
    renderEditor();

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "WEBLAB · Duyurular" }));
    });

    expect(Object.keys(sentBody(fetch))).toEqual(["items"]);
  });

  it("fails closed on an answer without the screen", async () => {
    fetch.mockResolvedValueOnce(respond({ partial: true, tracking: { enabled: false } }));
    renderEditor();

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "WEBLAB · Duyurular" }));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("Tercih kaydedilemedi");
    expect(screen.getByRole("switch", { name: "WEBLAB · Duyurular" })).toBeChecked();
  });

  it("server-renders the switches and the follow picker, with inline styles only on their hidden form inputs", () => {
    const html = renderToString(
      <CommunicationPreferencesEditor csrfToken="csrf-proof" focusCategory={null} initial={view} />,
    );
    const page = new DOMParser().parseFromString(html, "text/html");

    expect(html).not.toContain("Tercihlerin hazırlanıyor");
    expect(page.querySelectorAll('[role="switch"]').length).toBeGreaterThan(0);
    expect(page.querySelector('[role="combobox"]')).not.toBeNull();
    // The page CSP lets style attributes through (style-src-attr) and nothing else inline.
    // The settings list's own frame (skylcn's ListPanel) carries one on every page.
    const styled = [...page.querySelectorAll("[style]")].filter((element) => !element.matches("[data-slot='swap'] > div"));
    expect(styled.length).toBeGreaterThan(0);
    for (const element of styled) {
      expect(element.tagName).toBe("INPUT");
      expect(element.getAttribute("aria-hidden")).toBe("true");
    }
    expect(page.querySelector("style")).toBeNull();
  });
});

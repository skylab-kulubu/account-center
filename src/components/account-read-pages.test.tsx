import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(account)/page";
import { ShellInboxContext } from "@/components/shell-inbox";
import PermissionsPage from "@/app/(account)/permissions/page";
import PersonalInfoPage from "@/app/(account)/personal-info/page";
import { loadPermissions } from "@/server/permissions/page-data";
import type { PermissionsPageData } from "@/server/permissions/page-data";

const pageData = vi.hoisted(() => ({
  overview: {
    ok: true as const,
    value: {
      profile: {
        username: "ada",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.invalid",
        emailVerified: true,
        attributes: { schoolEmail: null, personalEmail: null, clubEmail: null as string | null, skyNumber: "24017", department: "Matematik", university: null },
        attributeMetadata: [],
      },
      authentication: { passwordConfigured: true, otpConfigured: false, passkeyCount: 1 },
    },
  },
}));

vi.mock("@/server/keycloak-account/page-data", () => ({
  loadOverview: vi.fn(async () => pageData.overview),
}));

const picture = vi.hoisted(() => ({ url: null as string | null }));

vi.mock("@/server/account-shell/identity", () => ({
  loadProfilePictureUrl: vi.fn(async () => picture.url),
}));

// Reads core itself, streamed in; membership.test.tsx covers it
vi.mock("@/components/membership", () => ({ HomeMembership: () => <li>Bu yılın üyeliği</li> }));

/** The browser's image loader as Base UI's Avatar probes it: `outcome` decides load or error. */
function stubImageLoader(outcome: "load" | "error") {
  vi.stubGlobal("Image", class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    complete = false;
    naturalWidth = 0;
    crossOrigin: string | null = null;
    set src(_value: string) {
      queueMicrotask(() => (outcome === "load" ? this.onload?.() : this.onerror?.()));
    }
  });
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
}));

// Reads its own data in the browser; access-requests.test.tsx covers it
vi.mock("@/components/access-requests", () => ({ AccessRequests: () => null }));

vi.mock("@/server/permissions/page-data", () => ({
  loadPermissions: vi.fn(),
}));

const permissionsFixture: PermissionsPageData = {
  ok: true,
  teamsProblem: null,
  value: {
    membership: "member",
    teams: [
      { path: "/UYELER/ARGE/WEBLAB", name: "WebLab", role: "leader", roleLabel: "Lider", publicListing: true, doorScan: true },
      { path: "/UYELER/GECEKODU", name: "GECEKODU", role: "member", roleLabel: "Ekip üyesi", publicListing: false, doorScan: false },
    ],
    privileges: [{ kind: "board", label: "Yönetim Kurulu", description: "Kulüp kaynaklarını ekip sınırı olmadan yönetebilirsin." }],
    applications: [
      {
        clientId: "core",
        name: "SKY LAB hesabı",
        description: "Superadmin ve SkyApp’in arkasındaki kulüp platformu.",
        permissions: [
          { code: "url:create", label: "Kısa bağlantı oluşturma", description: "skyl.app üzerinde kısa bağlantı oluşturabilirsin." },
          { code: "certificate:issue", label: "Sertifika verme", description: "Üyesi olduğun ekiplerin etkinliklerinde katılım sertifikası verebilirsin." },
        ],
        unlabelledCount: 1,
      },
      {
        clientId: "skynotify",
        name: "Notify",
        description: "Kulübün toplu e-posta ve duyuru aracı.",
        permissions: [{ code: "skynotify:access", label: "Notify’a giriş", description: "Notify arayüzünü açabilirsin." }],
        unlabelledCount: 0,
      },
    ],
    technical: {
      groupPaths: ["/UYELER", "/UYELER/ARGE/WEBLAB", "/UYELER/ARGE/WEBLAB/LIDERLER", "/UYELER/GECEKODU", "/UYELER/YK"],
      roles: [
        { clientId: "core", code: "certificate:issue" },
        { clientId: "core", code: "events:write" },
        { clientId: "core", code: "url:create" },
        { clientId: "skynotify", code: "skynotify:access" },
      ],
    },
  },
};

function textOutsideTechnicalDetails() {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("details").forEach((details) => details.remove());
  return copy.textContent ?? "";
}

describe("Account REST-backed pages", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    picture.url = null;
  });

  it("shows the person's profile photo, the one the account menu shows", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    stubImageLoader("load");
    picture.url = "https://cdn.yildizskylab.com/images/ada";
    render(await OverviewPage());
    const person = screen.getByRole("region", { name: "Ada Lovelace" });
    expect(await within(person).findByRole("img", { name: "Ada Lovelace" })).toHaveAttribute("src", "https://cdn.yildizskylab.com/images/ada");
    expect(within(person).queryByText("AL")).not.toBeInTheDocument();
  });

  it("falls back to the initials when the photo does not load", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    stubImageLoader("error");
    picture.url = "https://cdn.yildizskylab.com/images/gone";
    render(await OverviewPage());
    const person = screen.getByRole("region", { name: "Ada Lovelace" });
    await waitFor(() => expect(within(person).getByText("AL")).toBeInTheDocument());
    expect(within(person).queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows the initials when the person has no photo", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    render(await OverviewPage());
    const person = screen.getByRole("region", { name: "Ada Lovelace" });
    expect(within(person).getByText("AL")).toBeInTheDocument();
    expect(within(person).queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders the person and the security status, with the next step for anything missing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    render(await OverviewPage());
    expect(screen.getByRole("heading", { level: 1, name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getAllByText("ada@example.invalid").length).toBeGreaterThan(0);
    expect(screen.queryByText("E-posta doğrulanmadı")).not.toBeInTheDocument();
    const status = screen.getByRole("region", { name: "Güvenlik durumu" });
    expect(status).toHaveTextContent("1 öneri");
    expect(status).toHaveTextContent("Parola");
    expect(within(screen.getByRole("region", { name: "Kulüp profili" })).getAllByRole("listitem").at(-1)).toHaveTextContent("Bu yılın üyeliği");
    // A passkey makes the verification app optional; only the missing personal e-mail is advice
    expect(status).toHaveTextContent("İsteğe bağlı");
    const missing = within(status).getByRole("link", { name: "Kişisel e-posta" });
    expect(missing).toHaveAttribute("href", "/email");
    expect(missing).toHaveAccessibleDescription("Eklenmedi");
  });

  it("shows the primary e-mail nudge the e-mail answer names, linking into the e-mail page", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({
      primaryEmailNudge: "add-personal",
      personalEmail: null,
      csrfToken: "session-bound-csrf",
    }), { status: 200, headers: { "content-type": "application/json" } }));
    render(await OverviewPage());
    const nudge = await screen.findByRole("region", { name: "Okul adresin kapanırsa hesabına ulaşamayabilirsin" });
    expect(screen.getByRole("link", { name: "Kişisel adres ekle" })).toHaveAttribute("href", "/email?intent=add-personal");
    expect(fetchSpy).toHaveBeenCalledWith("/api/account/email/nudge", { cache: "no-store", credentials: "same-origin" });
    expect(nudge.compareDocumentPosition(screen.getByRole("heading", { name: "Güvenlik durumu" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows one line linking to the e-mail page when SkyNotify no longer mails an address", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => new Response(JSON.stringify(
      String(input) === "/api/account/email/delivery" ? { undeliverable: ["personal"] } : { primaryEmailNudge: null },
    ), { status: 200, headers: { "content-type": "application/json" } }));
    render(await OverviewPage());
    const link = await screen.findByRole("link", { name: "Adreslerinden birine e-posta ulaşmıyor." });
    expect(link).toHaveAttribute("href", "/email");
    expect(link.closest("p")).toHaveTextContent(/^Adreslerinden birine e-posta ulaşmıyor\.$/);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith("/api/account/email/delivery", { cache: "no-store", credentials: "same-origin" });
  });

  it.each([
    ["nothing is undeliverable", () => new Response(JSON.stringify({ undeliverable: [] }), { status: 200, headers: { "content-type": "application/json" } })],
    ["the answer is not the contract", () => new Response(JSON.stringify({ undeliverable: "personal" }), { status: 200, headers: { "content-type": "application/json" } })],
    ["the read fails", () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 })],
  ])("shows no delivery line when %s", async (_label, answer) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer());
    render(await OverviewPage());
    expect(await screen.findByRole("heading", { level: 1, name: "Ada Lovelace" })).toBeInTheDocument();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith("/api/account/email/delivery", expect.anything()));
    expect(screen.queryByText("Adreslerinden birine e-posta ulaşmıyor.")).not.toBeInTheDocument();
  });

  it("leads from the overview to every section and the pages people look for most", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    const { container } = render(await OverviewPage());
    // The wide screen's cards; a phone has its own list (below)
    const cards = within(container.querySelector<HTMLElement>(".home-grid")!);
    for (const [name, href] of [
      ["Ad", "/identity"],
      ["Parola", "/security"],
      ["Oturum açık cihazlar", "/sessions"],
      ["E-posta", "/email"],
      ["SKY numarası", "/club-profile"],
      ["İletişim tercihleri", "/communication-preferences"],
      ["KVKK metinleri, hesabı silme", "/privacy"],
      ["Yetkiler", "/permissions"],
      ["Uygulama ayarları", "/app-preferences"],
    ] as const) {
      expect(cards.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    expect(screen.getByText("24017")).toBeInTheDocument();
    expect(screen.getByText("Matematik")).toBeInTheDocument();
  });

  it("opens on a phone as Meta's Accounts Center: the title, the person's card, the sections as one list", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    const { container } = render(await OverviewPage());

    const title = screen.getByRole("heading", { level: 1, name: "Hesap Merkezi" });
    expect(title.closest("header")).toHaveAttribute("data-wide", "hidden");
    expect(title.closest("header")).toHaveTextContent(/^Hesap Merkezi$/);
    // The wide screen's title is the person's name; each layout hides the other's parts
    expect(screen.getByRole("heading", { level: 1, name: "Ada Lovelace" }).closest("section")).toHaveAttribute("data-wide-only");

    const profile = screen.getByRole("link", { name: "Ada Lovelace" });
    expect(profile).toHaveAttribute("href", "/personal-info");
    expect(profile.closest("[data-phone-only]")).not.toBeNull();
    expect(profile).toHaveAccessibleDescription(/ada@example\.invalid\s*@ada/);
    // The photo or initials are drawn, not read out twice
    expect(within(profile.closest("li")!).getByText("AL").closest("[aria-hidden='true']")).not.toBeNull();

    const list = screen.getByRole("navigation", { name: "Hesap ayarları" });
    expect(list).toHaveAttribute("data-phone-only");
    const rows = within(list).getAllByRole("link");
    for (const [index, [name, href]] of ([
      ["Kişisel bilgiler", "/personal-info"],
      // The missing personal e-mail is the one open piece of advice
      ["Parola ve güvenlik 1 öneri", "/security"],
      ["Veri ve gizlilik", "/privacy"],
      ["Uygulamalar", "/apps"],
    ] as const).entries()) {
      expect(rows[index]).toHaveAccessibleName(name);
      expect(rows[index]).toHaveAttribute("href", href);
    }
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      for (const icon of row.closest("li")!.querySelectorAll("svg")) expect(icon).toHaveAttribute("aria-hidden", "true");
    }

    // The security status stays on both; the other groups are shortcuts for wide screens
    const status = screen.getByRole("region", { name: "Güvenlik durumu" });
    expect(status.closest("[data-wide-only]")).toBeNull();
    for (const name of ["Kişisel bilgiler", "Kulüp profili", "Veri ve gizlilik", "Uygulamalar"]) {
      expect(within(container.querySelector<HTMLElement>(".home-grid")!).getByRole("region", { name }).closest("[data-wide-only]")).not.toBeNull();
    }
  });

  it("lists Bildirimler with its unseen count on the phone's home list when SkyNotify is there", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    render(<ShellInboxContext value={{ enabled: true, unseen: 120 }}>{await OverviewPage()}</ShellInboxContext>);
    const list = screen.getByRole("navigation", { name: "Hesap ayarları" });
    const inbox = within(list).getByRole("link", { name: /^Bildirimler\s*99\+\s*yeni bildirim$/ });
    expect(inbox).toHaveAttribute("href", "/notifications");
    expect(within(list).getAllByRole("link").map((row) => row.getAttribute("href"))).toEqual([
      "/personal-info", "/security", "/privacy", "/notifications", "/apps",
    ]);
  });

  it("keeps the title and the sections reachable when the profile cannot be read", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    const overview = pageData.overview;
    pageData.overview = {
      ok: false,
      problem: {
        type: "https://my.yildizskylab.com/problems/identity-unavailable",
        title: "Hesap bilgileri yüklenemedi",
        status: 503,
        detail: "Biraz sonra yeniden dene.",
      },
    } as unknown as typeof overview;
    try {
      render(await OverviewPage());
      // One title: seen on a phone, read out on wide screens
      const titles = screen.getAllByRole("heading", { level: 1 });
      expect(titles).toHaveLength(1);
      expect(titles[0]).toHaveTextContent("Hesap Merkezi");
      expect(titles[0]!.closest("header")).toHaveAttribute("data-wide", "screen-reader");
      expect(screen.getByText("Hesap bilgileri yüklenemedi")).toBeInTheDocument();
      const list = screen.getByRole("navigation", { name: "Hesap ayarları" });
      expect(within(list).getByRole("link", { name: "Parola ve güvenlik" })).toHaveAttribute("href", "/security");
    } finally {
      pageData.overview = overview;
    }
  });

  it("lists the Club e-mail among the e-mails only when the person holds one", async () => {
    render(await PersonalInfoPage());
    expect(within(screen.getByRole("region", { name: "E-posta" })).queryByText("Kulüp e-postası")).not.toBeInTheDocument();
    cleanup();

    const attributes = pageData.overview.value.profile.attributes;
    pageData.overview.value.profile.attributes = { ...attributes, clubEmail: "ada.lovelace@yildizskylab.com" };
    try {
      render(await PersonalInfoPage());
      const emails = screen.getByRole("region", { name: "E-posta" });
      const row = within(emails).getByRole("link", { name: /Kulüp e-postası/ });
      expect(row).toHaveAttribute("href", "/email");
      expect(row).toHaveAccessibleDescription("ada.lovelace@yildizskylab.com");
    } finally {
      pageData.overview.value.profile.attributes = attributes;
    }
  });

  it("renders teams, privilege level and application permissions in human language", async () => {
    vi.mocked(loadPermissions).mockResolvedValue(permissionsFixture);
    render(await PermissionsPage());

    expect(screen.getByRole("heading", { level: 1, name: "Yetkiler" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Ekiplerim" })).toBeInTheDocument();
    expect(screen.getByText("WebLab")).toBeInTheDocument();
    expect(screen.getByText("Lider")).toBeInTheDocument();
    expect(screen.getByText("Ekip kapı taraması açık")).toBeInTheDocument();
    expect(screen.getByText("Herkese açık listede")).toBeInTheDocument();
    expect(screen.getByText("GECEKODU")).toBeInTheDocument();
    expect(screen.getByText("Ekip üyesi")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Yetki seviyesi" })).toBeInTheDocument();
    expect(screen.getByText("Yönetim Kurulu")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Uygulama yetkileri" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "SKY LAB hesabı" })).toBeInTheDocument();
    expect(screen.getByText("Kısa bağlantı oluşturma")).toBeInTheDocument();
    expect(screen.getByText("Sertifika verme")).toBeInTheDocument();
    expect(screen.getByText(/1 teknik yetki daha var/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Notify" })).toBeInTheDocument();
    expect(screen.getByText("Notify’a giriş")).toBeInTheDocument();
    expect(document.querySelector("form, button")).toBeNull();

    const outside = textOutsideTechnicalDetails();
    for (const code of ["url:create", "certificate:issue", "events:write", "skynotify:access", "/UYELER"]) {
      expect(outside).not.toContain(code);
    }
    const details = document.querySelector("details");
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveTextContent("Teknik ayrıntılar");
    expect(screen.getByText("core · events:write")).not.toBeVisible();
    expect(screen.getByText("/UYELER/ARGE/WEBLAB/LIDERLER")).not.toBeVisible();
    expect(screen.getByText("core · url:create")).not.toBeVisible();
  });

  it("keeps application permissions and shows a banner when Account REST groups are unavailable", async () => {
    vi.mocked(loadPermissions).mockResolvedValue({
      ...permissionsFixture,
      teamsProblem: {
        type: "https://my.yildizskylab.com/problems/identity-unavailable",
        title: "Hesap bilgileri yüklenemedi",
        status: 503,
        detail: "Biraz sonra yeniden dene.",
      },
      value: {
        ...permissionsFixture.value,
        membership: "guest",
        teams: [],
        privileges: [],
        technical: { groupPaths: [], roles: permissionsFixture.value.technical.roles },
      },
    });
    render(await PermissionsPage());

    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("Hesap bilgileri yüklenemedi");
    expect(banner).toHaveTextContent(/Uygulama yetkilerin aşağıda görünmeye devam eder/);
    expect(screen.getByRole("link", { name: "Yeniden dene" })).toHaveAttribute("href", "/permissions");
    expect(screen.queryByText("Ekibin yok")).not.toBeInTheDocument();
    expect(screen.getByText("Kısa bağlantı oluşturma")).toBeInTheDocument();
    expect(screen.getByText("Kullanıcı")).toBeInTheDocument();
  });

  it("calls a team member a team member, in the team's row and at the level", async () => {
    vi.mocked(loadPermissions).mockResolvedValue({
      ok: true,
      teamsProblem: null,
      value: {
        membership: "member",
        teams: [{ path: "/UYELER/GECEKODU", name: "GECEKODU", role: "member", roleLabel: "Ekip üyesi", publicListing: false, doorScan: false }],
        privileges: [],
        applications: [],
        technical: { groupPaths: ["/UYELER/GECEKODU"], roles: [] },
      },
    });
    render(await PermissionsPage());

    expect(within(screen.getByRole("region", { name: "Ekiplerim" })).getByText("Ekip üyesi")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Yetki seviyesi" })).getByText("Ekip üyesi")).toBeInTheDocument();
    expect(screen.queryByText("Üye")).not.toBeInTheDocument();
  });

  it("renders the empty states for a person without teams or application roles", async () => {
    vi.mocked(loadPermissions).mockResolvedValue({
      ok: true,
      teamsProblem: null,
      value: { membership: "guest", teams: [], privileges: [], applications: [], technical: { groupPaths: ["/UYELER"], roles: [] } },
    });
    render(await PermissionsPage());

    expect(screen.getByText("Ekibin yok")).toBeInTheDocument();
    expect(screen.getByText("Kullanıcı")).toBeInTheDocument();
    expect(screen.getByText("Uygulama yetkin yok")).toBeInTheDocument();
    // Both empty sections keep the frame of the rows they stand in for.
    expect(screen.getByText("Ekibin yok").closest("[data-slot='list-panel']")).not.toBeNull();
    expect(screen.getByText("Uygulama yetkin yok").closest("[data-slot='list-panel']")).not.toBeNull();
    expect(screen.queryByText("Rol kodları")).not.toBeInTheDocument();
    expect(screen.getByText("Grup yolları")).not.toBeVisible();
  });

  it("shows the safe problem card and keeps the page chrome when the token cannot be read", async () => {
    vi.mocked(loadPermissions).mockResolvedValue({
      ok: false,
      problem: {
        type: "https://my.yildizskylab.com/problems/reauthentication-required",
        title: "Yeniden giriş yapman gerekiyor",
        status: 401,
        detail: "Oturumunun süresi doldu.",
      },
    });
    render(await PermissionsPage());

    expect(screen.getByRole("heading", { level: 1, name: "Yetkiler" })).toBeInTheDocument();
    expect(screen.getByText("Yeniden giriş yapman gerekiyor")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute("href", "/login?returnTo=%2Fpermissions");
    expect(screen.queryByText("Ekiplerim")).not.toBeInTheDocument();
    expect(document.querySelector("details")).toBeNull();
  });
});

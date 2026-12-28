import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClubProfilePage from "@/app/(account)/club-profile/page";
import { loadClubProfilePage } from "@/server/club-profile/page-data";
import type { ClubProfilePageData } from "@/server/club-profile/page-data";
import type { ClubProfileView } from "@/server/club-profile/service";

vi.mock("@/server/club-profile/page-data", () => ({
  loadClubProfilePage: vi.fn(),
}));

// Reads core itself, streamed in; membership.test.tsx covers it
vi.mock("@/components/membership", () => ({ ClubProfileMembership: () => <li>Bu yılın üyeliği</li> }));

vi.mock("@/components/apple-wallet-card", () => ({
  AppleWalletCard: ({ available, initialIssued }: { available: boolean; initialIssued: boolean }) => (
    <div data-testid="apple-wallet-card" data-available={String(available)} data-issued={String(initialIssued)} />
  ),
}));
vi.mock("@/components/skypass-wallet-card", () => ({
  SkyPassWalletCard: ({ initialIssued, csrfToken, appleOffered }: { initialIssued: boolean; csrfToken: string; appleOffered?: boolean }) => (
    <div data-testid="skypass-wallet-card" data-apple-offered={appleOffered} data-csrf={csrfToken} data-issued={String(initialIssued)} />
  ),
}));

vi.mock("@/components/team-page-consent", () => ({
  TeamPageConsentSection: ({ initial, csrfToken, returnTo }: { initial: string | null; csrfToken: string; returnTo: string }) => (
    <div data-testid="team-page-consent" data-csrf={csrfToken} data-initial={String(initial)} data-return-to={returnTo} />
  ),
}));

vi.mock("@/components/club-profile-editor", () => ({
  ClubProfileEditor: ({ initial, csrfToken }: { initial: ClubProfileView; csrfToken: string }) => (
    <div data-testid="club-profile-editor" data-csrf={csrfToken}>{initial.faculty}</div>
  ),
}));

const clubProfile: ClubProfileView = {
  skyNumber: "SKY-0000042",
  studentCardLinked: true,
  schoolEmail: "ada@std.yildiz.edu.tr",
  phone: "+905551112233",
  university: "Yıldız Teknik Üniversitesi",
  faculty: "Elektrik-Elektronik Fakültesi",
  department: "Bilgisayar Mühendisliği",
  linkedin: "https://www.linkedin.com/in/ada-lovelace",
  profilePictureUrl: "https://cdn.yildizskylab.com/media/profile/picture.webp",
  ytuLinked: false,
  updatedAt: "2026-09-21T13:10:41.130Z",
};

const identity: ClubProfilePageData["identity"] = {
  ok: true,
  value: {
    displayName: "Ada Lovelace",
    email: "ada@std.yildiz.edu.tr",
    schoolEmail: "ada@std.yildiz.edu.tr",
    skyNumber: "SKY-0000042",
  },
};

const reauthProblem = {
  type: "https://my.yildizskylab.com/problems/reauthentication-required",
  title: "Yeniden giriş yapman gerekiyor",
  status: 401,
  detail: "Oturumunun süresi doldu.",
};

function pageData(overrides: Partial<ClubProfilePageData> = {}): ClubProfilePageData {
  return {
    identity,
    clubProfile: { status: "ready", value: clubProfile },
    skyPassWallet: { status: "hidden" },
    appleWallet: { status: "hidden" },
    teamPage: { status: "hidden" },
    csrfToken: "session-bound-csrf",
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Kulüp profili page", () => {
  it("renders the read-only membership rows and mounts the editor with the session proof", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData());
    render(await ClubProfilePage());

    expect(screen.getByRole("heading", { level: 1, name: "Kulüp profili" })).toBeInTheDocument();
    expect(screen.getByText("SKY-0000042")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Öğrenci kartı" })).toHaveAccessibleDescription("Bağlı");
    expect(screen.getByText("Okul e-postası")).toBeInTheDocument();
    expect(screen.getByText(/\+905551112233/)).toBeInTheDocument();
    expect(screen.getByText("Okul adresi YTÜ hesabından gelir; telefonu yönetim ekibi günceller.")).toBeInTheDocument();
    // This year's membership arrives late: last, so it moves no other row
    expect(within(screen.getByRole("region", { name: "Üyelik" })).getAllByRole("listitem").at(-1)).toHaveTextContent("Bu yılın üyeliği");
    const editor = screen.getByTestId("club-profile-editor");
    expect(editor).toHaveAttribute("data-csrf", "session-bound-csrf");
    expect(editor).toHaveTextContent("Elektrik-Elektronik Fakültesi");
  });

  it("shows the Google Wallet section only while core offers it", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData());
    const { unmount } = render(await ClubProfilePage());
    expect(screen.queryByTestId("skypass-wallet-card")).not.toBeInTheDocument();
    unmount();

    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({ skyPassWallet: { status: "ready", issued: true } }));
    render(await ClubProfilePage());
    const card = screen.getByTestId("skypass-wallet-card");
    expect(card).toHaveAttribute("data-issued", "true");
    expect(card).toHaveAttribute("data-csrf", "session-bound-csrf");
    expect(card).not.toHaveAttribute("data-apple-offered");
    expect(screen.queryByTestId("apple-wallet-card")).not.toBeInTheDocument();
  });

  it("shows the Apple Wallet section beside Google's only while core offers it", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({
      skyPassWallet: { status: "ready", issued: false },
      appleWallet: { status: "ready", available: false, issued: true },
    }));
    render(await ClubProfilePage());
    expect(screen.getByTestId("skypass-wallet-card")).toHaveAttribute("data-apple-offered", "true");
    const card = screen.getByTestId("apple-wallet-card");
    expect(card).toHaveAttribute("data-available", "false");
    expect(card).toHaveAttribute("data-issued", "true");
  });

  it("shows the team page switch only while core records consents", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData());
    const { unmount } = render(await ClubProfilePage());
    expect(screen.queryByTestId("team-page-consent")).not.toBeInTheDocument();
    unmount();

    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({ teamPage: { status: "shown", value: "shown" } }));
    render(await ClubProfilePage());
    const section = screen.getByTestId("team-page-consent");
    expect(section).toHaveAttribute("data-initial", "shown");
    expect(section).toHaveAttribute("data-csrf", "session-bound-csrf");
    expect(section).toHaveAttribute("data-return-to", "/club-profile");
  });

  it("shows the unlinked card and missing phone states without ever offering to edit them", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({
      clubProfile: { status: "ready", value: { ...clubProfile, studentCardLinked: false, phone: null, skyNumber: null } },
      identity: { ...identity, value: { ...identity.value, skyNumber: null } },
    }));
    render(await ClubProfilePage());

    expect(screen.getByText(/^Bağlı değil\. Kartı SkyApp’teki SkyPass ekranından bağla/)).toBeInTheDocument();
    expect(screen.getAllByText("Kayıtlı değil").length).toBeGreaterThan(0);
    expect(screen.getByText(/telefonu yönetim ekibi günceller/)).toBeInTheDocument();
    expect(screen.getByText("Henüz verilmedi")).toBeInTheDocument();
    expect(document.querySelector('input[name="phone"], input[name="skyNumber"], input[name="firstName"]')).toBeNull();
  });

  it("keeps the Keycloak identity and explains the disabled state when core is off", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({ clubProfile: { status: "disabled" } }));
    render(await ClubProfilePage());

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("Kulüp profili kullanılamıyor");
    expect(screen.getAllByText("ada@std.yildiz.edu.tr")).toHaveLength(1);
    expect(screen.getByText("SKY-0000042")).toBeInTheDocument();
    expect(screen.getAllByText("Kullanılamıyor")).toHaveLength(2);
    expect(screen.queryByTestId("club-profile-editor")).not.toBeInTheDocument();
    expect(screen.queryByText("Bağlı")).not.toBeInTheDocument();
  });

  it("shows a 503 banner with retry while still rendering the identity summary when core is down", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({
      clubProfile: {
        status: "problem",
        problem: {
          type: "https://my.yildizskylab.com/problems/club-profile-unavailable",
          title: "Kulüp profili yüklenemedi",
          status: 503,
          detail: "Core hizmeti yanıt vermedi. Kulüp profilin değişmedi; kısa bir süre sonra yeniden deneyebilirsin.",
        },
      },
    }));
    render(await ClubProfilePage());

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("Kulüp profili yüklenemedi");
    expect(within(notice).getByRole("link", { name: "Yeniden dene" })).toHaveAttribute("href", "/club-profile");
    expect(screen.getAllByText("ada@std.yildiz.edu.tr")).toHaveLength(1);
    expect(screen.getAllByText("Yüklenemedi")).toHaveLength(2);
    expect(screen.queryByTestId("club-profile-editor")).not.toBeInTheDocument();
  });

  it("offers a single re-login card when both reads failed on the session token", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({
      identity: { ok: false, problem: reauthProblem },
      clubProfile: { status: "problem", problem: { ...reauthProblem, type: "https://my.yildizskylab.com/problems/club-profile-reauthentication" } },
    }));
    render(await ClubProfilePage());

    expect(screen.getByRole("heading", { level: 1, name: "Kulüp profili" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Yeniden giriş yap" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute("href", "/login?returnTo=%2Fclub-profile");
    expect(screen.queryByTestId("club-profile-editor")).not.toBeInTheDocument();
  });

  it("links a core-only re-login problem to the login page while the identity still renders", async () => {
    vi.mocked(loadClubProfilePage).mockResolvedValue(pageData({
      clubProfile: {
        status: "problem",
        problem: {
          type: "https://my.yildizskylab.com/problems/club-profile-reauthentication",
          title: "Kulüp profili için yeniden giriş yapman gerekiyor",
          status: 401,
          detail: "Oturumunun core erişimi doğrulanamadı.",
        },
      },
    }));
    render(await ClubProfilePage());

    expect(screen.getByRole("link", { name: "Yeniden giriş yap" })).toHaveAttribute("href", "/login?returnTo=%2Fclub-profile");
  });
});

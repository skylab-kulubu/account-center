import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubProfileMembership, HomeMembership } from "@/components/membership";
import { MEMBERSHIP_ASK_GAP_MS, MembershipProvider } from "@/components/membership-provider";
import { HomeMembershipRow, MembershipRow } from "@/components/membership-row";
import { MembershipStrip } from "@/components/membership-strip";
import type { Membership, MembershipPayload } from "@/lib/membership";
import { loadMembership } from "@/server/membership/read";

vi.mock("@/server/membership/read", () => ({ loadMembership: vi.fn() }));

const currentPath = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => currentPath.pathname }));

const year = { label: "2026–2027", endsOn: "2027-08-31", feeKurus: 2000, paymentNote: "Çarşamba standında elden.\nHavale: SKY LAB" };
const member: Membership = { status: "member", year, payment: { amountKurus: 2000, receivedOn: "2026-12-24" }, reminder: false, past: ["2025–2026", "2024–2025"] };
/** Has just verified the address they paid with; core links the record within minutes. */
const unlinked: Membership = { ...member, payment: null };
const registered: Membership = { status: "not_member", year, payment: null, reminder: false, past: [] };

afterEach(cleanup);

describe("the club profile's membership row", () => {
  const show = async (membership: Membership | null) => {
    vi.mocked(loadMembership).mockResolvedValue(membership);
    return render(<ul>{await ClubProfileMembership()}</ul>);
  };

  it("says a member is one until the last day, and opens to the payment and the past years", async () => {
    await show(member);
    const row = screen.getByRole("button", { name: "2026–2027 yılı" });
    expect(row).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "2026–2027 yılı" });
    expect(dialog).toHaveTextContent("Ödeme günü24.12.2026");
    expect(dialog).toHaveTextContent("Tutar20 TL");
    expect(dialog).toHaveTextContent("Geçmiş yıllar2025–2026, 2024–2025");
    expect(dialog).not.toHaveTextContent("Nasıl ödenir");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("tells a registered person they are not a member and how to pay", async () => {
    await show(registered);
    const row = screen.getByRole("button", { name: "2026–2027 yılı" });
    expect(row).toHaveAccessibleDescription("Üye değilsin");
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Yıllık ücret20 TL");
    expect(within(dialog).getByRole("region", { name: "Nasıl ödenir" })).toHaveTextContent("Çarşamba standında elden.");
    expect(dialog).not.toHaveTextContent("Geçmiş yıllar");
  });

  it("says a member whose payment is not linked yet is one, with no amount, day or how to pay", async () => {
    await show(unlinked);
    const row = screen.getByRole("button", { name: "2026–2027 yılı" });
    expect(row).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Geçmiş yıllar2025–2026, 2024–2025");
    for (const text of ["Ödeme günü", "Tutar", "Yıllık ücret", "Nasıl ödenir"]) expect(dialog).not.toHaveTextContent(text);
  });

  it("does not open when there is nothing behind it", async () => {
    await show({ ...unlinked, past: [] });
    expect(screen.getByText("Üyesin, son gün 31.08.2027")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is not there while there is nothing certain to say", async () => {
    const { container } = await show(null);
    expect(container.querySelector("ul")).toBeEmptyDOMElement();
  });
});

describe("the home page's membership row", () => {
  it("says the state and leads to the club profile", async () => {
    vi.mocked(loadMembership).mockResolvedValue(member);
    render(<ul>{await HomeMembership()}</ul>);
    const row = screen.getByRole("link", { name: "2026–2027 yılı üyeliği" });
    expect(row).toHaveAttribute("href", "/club-profile");
    expect(row).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
  });

  it("is not there without an answer", async () => {
    vi.mocked(loadMembership).mockResolvedValue(null);
    expect(await HomeMembership()).toBeNull();
  });
});

const reminded: Membership = { ...registered, reminder: true };
const fetchMock = vi.fn<typeof fetch>();
const answer = (membership: Membership | null, known = true) => {
  const body: MembershipPayload = { membership, known };
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
};
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const strip = () => document.querySelector("[aria-live]");

let now = 1_000_000;
/** The tab, or SkyApp, comes back to the front `after` milliseconds later. */
async function comeBack(after = MEMBERSHIP_ASK_GAP_MS) {
  now += after;
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await settle();
}

beforeEach(() => {
  currentPath.pathname = "/";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the strip over every page", () => {
  const tree = () => <MembershipProvider><MembershipStrip /></MembershipProvider>;

  it("adds its text to a live region that was there before, once, without a close button or taking the focus", async () => {
    fetchMock.mockResolvedValue(answer(reminded));
    render(<MembershipProvider><input aria-label="Alan" /><MembershipStrip /></MembershipProvider>);
    screen.getByLabelText("Alan").focus();
    const region = strip()!;
    expect(region).toBeEmptyDOMElement();
    expect(region).toHaveAttribute("aria-live", "polite");
    await settle();
    expect(strip()).toBe(region);
    expect(region).toHaveTextContent("2026–2027 yılı üyesi değilsin. Yıllık ücret 20 TL.");
    expect(screen.queryByRole("status")).toBeNull();
    expect(within(region as HTMLElement).getAllByRole("button").map((button) => button.textContent)).toEqual(["Nasıl ödenir"]);
    expect(screen.getByLabelText("Alan")).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/account/membership", expect.objectContaining({ cache: "no-store", credentials: "same-origin" }));
  });

  it("opens how to pay, and gives the focus back", async () => {
    fetchMock.mockResolvedValue(answer(reminded));
    render(tree());
    const button = await screen.findByRole("button", { name: "Nasıl ödenir" });
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Nasıl ödenir" });
    expect(dialog).toHaveTextContent("Çarşamba standında elden.");
    expect(dialog).toHaveTextContent("20 TL");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("has no button when the club wrote no note", async () => {
    fetchMock.mockResolvedValue(answer({ ...reminded, year: { ...year, paymentNote: null } }));
    render(tree());
    await settle();
    expect(strip()).toHaveTextContent("üyesi değilsin");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is gone on the next page once the payment is recorded", async () => {
    fetchMock.mockResolvedValueOnce(answer(reminded)).mockResolvedValueOnce(answer(member));
    const { rerender } = render(tree());
    await settle();
    expect(strip()).toHaveTextContent("üyesi değilsin");
    currentPath.pathname = "/security";
    rerender(tree());
    await settle();
    expect(strip()).toBeEmptyDOMElement();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is gone when the tab or SkyApp comes back to the front after the payment, and asks no more", async () => {
    fetchMock.mockResolvedValueOnce(answer(reminded)).mockResolvedValueOnce(answer(member));
    render(tree());
    await settle();
    await comeBack();
    expect(strip()).toBeEmptyDOMElement();
    await comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is gone when the window is focused again beside another one, asking within the same limit", async () => {
    fetchMock.mockImplementationOnce(async () => answer(reminded)).mockImplementation(async () => answer(member));
    render(tree());
    await settle();
    const focus = async (after: number) => {
      now += after;
      act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
    };
    await focus(MEMBERSHIP_ASK_GAP_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await focus(1);
    expect(strip()).toBeEmptyDOMElement();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("asks once however often the person switches back and forth", async () => {
    fetchMock.mockImplementation(async () => answer(reminded));
    render(tree());
    await settle();
    await comeBack(MEMBERSHIP_ASK_GAP_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await comeBack(1);
    for (let turn = 0; turn < 5; turn += 1) await comeBack(100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not ask while the tab goes to the back", async () => {
    fetchMock.mockImplementation(async () => answer(reminded));
    render(tree());
    await settle();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["core did not answer", async () => answer(null, false)],
    ["the request failed", async () => { throw new TypeError("offline"); }],
    ["the answer is not the contract", async () => new Response("<html>", { status: 200 })],
  ])("asks again when the tab comes back if %s the first time", async (_name, first) => {
    fetchMock.mockImplementationOnce(first).mockResolvedValueOnce(answer(reminded));
    render(tree());
    await settle();
    expect(strip()).toBeEmptyDOMElement();
    await comeBack();
    expect(strip()).toHaveTextContent("üyesi değilsin");
  });

  it("goes silent when a later answer fails, and comes back with the next one", async () => {
    fetchMock.mockResolvedValueOnce(answer(reminded)).mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(answer(reminded));
    render(tree());
    await settle();
    await comeBack();
    expect(strip()).toBeEmptyDOMElement();
    await comeBack();
    expect(strip()).toHaveTextContent("üyesi değilsin");
  });

  it.each([["a member", member], ["nobody core knows a year for", null]])("draws nothing for %s and does not ask again", async (_name, membership) => {
    fetchMock.mockImplementation(async () => answer(membership));
    const { rerender } = render(tree());
    await settle();
    currentPath.pathname = "/security";
    rerender(tree());
    await comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(strip()).toBeEmptyDOMElement();
  });

  it("draws nothing for a registered person who is in no team", async () => {
    fetchMock.mockImplementation(async () => answer(registered));
    render(tree());
    await settle();
    expect(strip()).toBeEmptyDOMElement();
  });
});

describe("a row that is already on screen", () => {
  const page = (row: ReactNode) => <MembershipProvider><ul>{row}</ul></MembershipProvider>;

  it("says the same as the strip once the payment is recorded", async () => {
    fetchMock.mockResolvedValueOnce(answer(registered)).mockResolvedValueOnce(answer(member));
    render(page(<MembershipRow membership={registered} read="1" />));
    await settle();
    expect(screen.getByRole("button")).toHaveAccessibleDescription("Üye değilsin");
    await comeBack();
    expect(screen.getByRole("button")).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
  });

  it.each([
    ["club profile", (membership: Membership) => <MembershipRow key="1" membership={membership} read="1" />],
    ["home page", (membership: Membership) => <HomeMembershipRow key="1" membership={membership} read="1" />],
  ])("does not say an old 'Üye değilsin' on the %s when Back brings the page from the router's cache", async (_name, row) => {
    fetchMock.mockResolvedValueOnce(answer(registered)).mockResolvedValueOnce(answer(member));
    const { rerender } = render(page(row(registered)));
    await settle();
    expect(screen.getByText("Üye değilsin")).toBeInTheDocument();
    rerender(page(null));
    rerender(page(row(registered)));
    // Not even for a moment
    expect(screen.queryByText("Üye değilsin")).toBeNull();
    await settle();
    expect(screen.getByText("Üyesin, son gün 31.08.2027")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("comes back as it was when core confirms it, and stays silent when core does not answer", async () => {
    fetchMock.mockResolvedValueOnce(answer(registered)).mockResolvedValueOnce(answer(registered)).mockResolvedValueOnce(answer(null, false));
    const row = <MembershipRow key="1" membership={registered} read="1" />;
    const { rerender } = render(page(row));
    await settle();
    rerender(page(null));
    rerender(page(row));
    await settle();
    expect(screen.getByText("Üye değilsin")).toBeInTheDocument();
    rerender(page(null));
    rerender(page(row));
    await settle();
    expect(screen.queryByText("Üye değilsin")).toBeNull();
  });

  it("takes the strip away when the page is read again and its row knows of the payment", async () => {
    fetchMock.mockImplementationOnce(async () => answer(reminded)).mockImplementation(async () => answer(member));
    const whole = (row: ReactNode) => <MembershipProvider><MembershipStrip /><ul>{row}</ul></MembershipProvider>;
    const { rerender } = render(whole(<MembershipRow key="1" membership={reminded} read="1" />));
    await settle();
    expect(strip()).toHaveTextContent("üyesi değilsin");
    rerender(whole(<MembershipRow key="2" membership={member} read="2" />));
    await settle();
    expect(strip()).toBeEmptyDOMElement();
    expect(screen.getByRole("button")).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows the payment once core has linked it and the tab comes back, and asks no more", async () => {
    fetchMock.mockImplementationOnce(async () => answer(unlinked)).mockImplementation(async () => answer(member));
    render(<MembershipProvider><MembershipStrip /><ul><MembershipRow membership={{ ...unlinked, past: [] }} read="1" /></ul></MembershipProvider>);
    await settle();
    expect(strip()).toBeEmptyDOMElement();
    // Nothing asks by itself, nor within the limit
    await comeBack(MEMBERSHIP_ASK_GAP_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await comeBack(1);
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Ödeme günü24.12.2026");
    await comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not ask for a member's row when nobody said the person has not paid", async () => {
    fetchMock.mockImplementation(async () => answer(member));
    const { rerender } = render(page(<MembershipRow key="1" membership={member} read="1" />));
    await settle();
    rerender(page(<MembershipRow key="2" membership={member} read="2" />));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a member's row when core stops answering", async () => {
    fetchMock.mockImplementation(async () => answer(null, false));
    render(page(<MembershipRow membership={member} read="1" />));
    await settle();
    await comeBack();
    expect(screen.getByRole("button")).toHaveAccessibleDescription("Üyesin, son gün 31.08.2027");
  });
});

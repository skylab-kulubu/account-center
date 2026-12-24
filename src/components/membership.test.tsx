import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubProfileMembership, HomeMembership } from "@/components/membership";
import { MembershipStrip } from "@/components/membership-strip";
import type { Membership, MembershipReminder } from "@/lib/membership";
import { loadMembership } from "@/server/membership/read";

vi.mock("@/server/membership/read", () => ({ loadMembership: vi.fn() }));

const currentPath = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => currentPath.pathname }));

const year = { label: "2026–2027", endsOn: "2027-08-31", feeKurus: 2000, paymentNote: "Çarşamba standında elden.\nHavale: SKY LAB" };
const member: Membership = { status: "member", year, payment: { amountKurus: 2000, receivedOn: "2026-12-24" }, reminder: false, past: ["2025–2026", "2024–2025"] };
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

describe("the strip over every page", () => {
  const reminder: MembershipReminder = { label: "2026–2027", feeKurus: 2000, paymentNote: year.paymentNote };
  const answer = (value: MembershipReminder | null) => new Response(JSON.stringify({ reminder: value }), { status: 200, headers: { "content-type": "application/json" } });
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    currentPath.pathname = "/";
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("says it once, without a close button and without taking the focus", async () => {
    fetchMock.mockResolvedValue(answer(reminder));
    render(<><input aria-label="Alan" /><MembershipStrip /></>);
    screen.getByLabelText("Alan").focus();
    const strip = await screen.findByRole("status");
    expect(strip).toHaveTextContent("2026–2027 yılı üyesi değilsin. Yıllık ücret 20 TL.");
    expect(within(strip).getAllByRole("button").map((button) => button.textContent)).toEqual(["Nasıl ödenir"]);
    expect(screen.getByLabelText("Alan")).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledWith("/api/account/membership", expect.objectContaining({ cache: "no-store", credentials: "same-origin" }));
  });

  it("opens how to pay, and gives the focus back", async () => {
    fetchMock.mockResolvedValue(answer(reminder));
    render(<MembershipStrip />);
    const button = await screen.findByRole("button", { name: "Nasıl ödenir" });
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Nasıl ödenir" });
    expect(dialog).toHaveTextContent("Çarşamba standında elden.");
    expect(dialog).toHaveTextContent("20 TL");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("has no button when the club wrote no note", async () => {
    fetchMock.mockResolvedValue(answer({ ...reminder, paymentNote: null }));
    render(<MembershipStrip />);
    expect(within(await screen.findByRole("status")).queryByRole("button")).toBeNull();
  });

  it("is gone on the next page once the payment is recorded", async () => {
    fetchMock.mockResolvedValueOnce(answer(reminder)).mockResolvedValueOnce(answer(null));
    const { rerender } = render(<MembershipStrip />);
    await screen.findByRole("status");
    currentPath.pathname = "/security";
    rerender(<MembershipStrip />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("goes silent when a later answer fails, and comes back with the next one", async () => {
    fetchMock.mockResolvedValueOnce(answer(reminder)).mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(answer(reminder));
    const { rerender } = render(<MembershipStrip />);
    await screen.findByRole("status");
    currentPath.pathname = "/security";
    rerender(<MembershipStrip />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    currentPath.pathname = "/email";
    rerender(<MembershipStrip />);
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it.each([
    ["there is no reminder", () => answer(null)],
    ["the session is over", () => new Response(JSON.stringify({ error: "authentication_required" }), { status: 401 })],
    ["the answer is not the contract", () => new Response("<html>", { status: 200 })],
  ])("draws nothing when %s, and does not ask again on the next page", async (_name, response) => {
    fetchMock.mockImplementation(async () => response());
    const { container, rerender } = render(<MembershipStrip />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    currentPath.pathname = "/security";
    rerender(<MembershipStrip />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container).toBeEmptyDOMElement();
  });
});

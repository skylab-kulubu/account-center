"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { membershipFrom } from "@/lib/membership";
import type { Membership, MembershipPayload } from "@/lib/membership";

/** A person moving back and forth between tabs or apps asks at most this often. */
export const MEMBERSHIP_ASK_GAP_MS = 10_000;

/** What the browser heard last; `order` counts the questions, so a row can tell whether the answer is newer than itself. */
type Latest = MembershipPayload & { order: number };

type Live = {
  latest: Latest | null;
  /** How many questions were asked so far. */
  asked(): number;
  /** Whether this server read was already on screen: the router keeps left pages and brings them back as they were. */
  seen(read: string): boolean;
  show(read: string, membership: Membership): void;
};

const MembershipContext = createContext<Live>({ latest: null, asked: () => 0, seen: () => false, show: () => undefined });

const NO_ANSWER: MembershipPayload = { membership: null, known: false };

async function readMembershipAnswer(signal: AbortSignal): Promise<MembershipPayload> {
  try {
    const response = await fetch("/api/account/membership", { cache: "no-store", credentials: "same-origin", signal });
    if (!response.ok) return NO_ANSWER;
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || !("known" in body) || body.known !== true) return NO_ANSWER;
    return { membership: membershipFrom("membership" in body ? body.membership : null), known: true };
  } catch {
    return NO_ANSWER;
  }
}

/**
 * The browser's own reading of the yearly membership, shared by the strip and the rows so they
 * never contradict each other. Asked after the page is shown, so no page waits for core. Asked
 * again on the next page once the strip has been shown, when the tab or SkyApp comes back to the
 * front while the person counts as unpaid or core has not answered, when Back brings an old
 * "Üye değilsin" row, and when a page read again already shows the payment. A member whose payment
 * core has not linked yet is asked about when the tab comes back; one whose payment is known is
 * not asked about again.
 */
export function MembershipProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [latest, setLatest] = useState<Latest | null>(null);
  const reads = useRef(new Set<string>());
  const state = useRef({ asked: 0, askedAt: 0, queued: false, known: false, unpaid: false, unlinked: false, reminded: false });
  const request = useRef<AbortController | null>(null);

  /** Asks once for everything that wanted to ask in the same moment; a newer question replaces the older. */
  const ask = useCallback(() => {
    if (state.current.queued) return;
    state.current.queued = true;
    queueMicrotask(() => {
      state.current.queued = false;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const order = ++state.current.asked;
      state.current.askedAt = Date.now();
      void readMembershipAnswer(controller.signal).then((answer) => {
        if (controller.signal.aborted) return;
        if (answer.known) {
          state.current.known = true;
          state.current.unpaid = answer.membership?.status === "not_member";
          state.current.unlinked = answer.membership?.status === "member" && answer.membership.payment === null;
        }
        if (answer.membership?.reminder) state.current.reminded = true;
        setLatest({ ...answer, order });
      });
    });
  }, []);

  useEffect(() => {
    if (state.current.asked === 0 || state.current.reminded) ask();
  }, [ask, pathname]);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const onVisible = () => {
      const { asked, askedAt, known, unpaid, unlinked } = state.current;
      if (document.visibilityState !== "visible" || asked === 0 || (known && !unpaid && !unlinked)) return;
      if (Date.now() - askedAt >= MEMBERSHIP_ASK_GAP_MS) ask();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    // Two windows side by side: this one was never hidden
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [ask]);

  // These three never change, so a row's effect runs once
  const asked = useCallback(() => state.current.asked, []);
  const seen = useCallback((read: string) => reads.current.has(read), []);
  const show = useCallback((read: string, membership: Membership) => {
    if (membership.status === "not_member") {
      state.current.unpaid = true;
      if (reads.current.has(read)) ask();
    } else if (state.current.unpaid) {
      // The page itself was read again and knows of the payment; the strip has to hear of it too
      ask();
    }
    reads.current.add(read);
  }, [ask]);
  const live = useMemo<Live>(() => ({ latest, asked, seen, show }), [asked, latest, seen, show]);

  return <MembershipContext.Provider value={live}>{children}</MembershipContext.Provider>;
}

/** The latest answer of the browser's own reading; null before the first one. */
export function useLatestMembership(): Membership | null {
  return useContext(MembershipContext).latest?.membership ?? null;
}

/**
 * What a row may say, from the server's `read` and anything the browser heard after it. An unpaid
 * state that is old, because the row came back from the router's cache or core stopped answering,
 * is not said until core confirms it: the person may have paid meanwhile. Mount the row with
 * `read` as its key.
 */
export function useShownMembership(read: string, membership: Membership): Membership | null {
  const { latest, asked, seen, show } = useContext(MembershipContext);
  const [mount] = useState(() => ({ asked: asked(), restored: seen(read) }));
  useEffect(() => show(read, membership), [membership, read, show]);

  const newer = latest !== null && latest.order > mount.asked ? latest : null;
  if (newer?.known) return newer.membership;
  if (membership.status === "member") return membership;
  return newer || mount.restored ? null : membership;
}

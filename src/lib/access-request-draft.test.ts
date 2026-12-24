import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDraft, DRAFT_LIFETIME_MS, readDraft, saveDraft } from "@/lib/access-request-draft";

const draft = { groupId: "id-WEBLAB", justification: "React yazıyorum." };

describe("the draft of an access request", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("comes back to the person who wrote it, until it is cleared", () => {
    saveDraft("ada", draft);
    expect(readDraft("ada")).toEqual(draft);
    expect(readDraft("ada")).toEqual(draft);
    clearDraft();
    expect(readDraft("ada")).toBeNull();
  });

  it("is deleted when somebody else reads it", () => {
    saveDraft("ada", draft);
    expect(readDraft("deniz")).toBeNull();
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("is deleted once it is old", () => {
    saveDraft("ada", draft);
    vi.advanceTimersByTime(DRAFT_LIFETIME_MS - 1);
    expect(readDraft("ada")).toEqual(draft);
    vi.advanceTimersByTime(1);
    expect(readDraft("ada")).toBeNull();
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("is not kept without a justification", () => {
    saveDraft("ada", draft);
    saveDraft("ada", { ...draft, justification: "  \n" });
    expect(window.sessionStorage).toHaveLength(0);
  });

  it.each(["not json", "[]", "7", JSON.stringify({ person: "ada", savedAt: 0, groupId: 1, justification: "x" })])("deletes what it cannot read: %s", (kept) => {
    saveDraft("ada", draft);
    window.sessionStorage.setItem(window.sessionStorage.key(0)!, kept);
    expect(readDraft("ada")).toBeNull();
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("does without storage", () => {
    const closed = () => {
      throw new DOMException("closed", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(closed);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(closed);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(closed);
    expect(() => saveDraft("ada", draft)).not.toThrow();
    expect(readDraft("ada")).toBeNull();
  });
});

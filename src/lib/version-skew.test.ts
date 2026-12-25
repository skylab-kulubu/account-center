import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isVersionSkew, recoverFromVersionSkew } from "./version-skew";

const named = (name: string, message: string) => Object.assign(new Error(message), { name });
const GONE = named("ChunkLoadError", "Failed to load chunk /_next/static/chunks/0a1b.js");

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("isVersionSkew", () => {
  it("knows a missing file of the page's own build and an unknown Server Action", () => {
    expect(isVersionSkew(GONE)).toBe(true);
    expect(
      isVersionSkew(
        Object.assign(new Error("Loading CSS chunk 7 failed.\n(/_next/static/css/7.css)"), {
          code: "CSS_CHUNK_LOAD_FAILED",
        }),
      ),
    ).toBe(true);
    // Next's own class: its name is what the check reads
    expect(isVersionSkew(new UnrecognizedActionError("Server Action was not found"))).toBe(true);
  });

  it("leaves every other error alone", () => {
    expect(isVersionSkew(named("ChunkLoadError", "Loading chunk 7 failed."))).toBe(false);
    expect(isVersionSkew(new Error("/_next/static/chunks/0a1b.js"))).toBe(false);
    expect(isVersionSkew(null)).toBe(false);
    expect(isVersionSkew("ChunkLoadError")).toBe(false);
  });
});

describe("recoverFromVersionSkew", () => {
  it("loads the page once; a failure right after keeps the error screen, one much later loads again", () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    expect(recoverFromVersionSkew(GONE, reload)).toBe(true);
    expect(recoverFromVersionSkew(GONE, reload)).toBe(false);
    vi.advanceTimersByTime(4 * 60_000);
    expect(recoverFromVersionSkew(GONE, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(recoverFromVersionSkew(GONE, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not load again when the tab cannot remember it, has no connection, or for another error", () => {
    const reload = vi.fn();
    const closed = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("closed");
    });
    expect(recoverFromVersionSkew(GONE, reload)).toBe(false);
    closed.mockRestore();
    const offline = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    expect(recoverFromVersionSkew(GONE, reload)).toBe(false);
    offline.mockRestore();
    expect(recoverFromVersionSkew(new Error("boom"), reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

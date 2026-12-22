import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reloadPage } from "@/lib/reload-page";
import ErrorPage from "./error";

vi.mock("@/lib/reload-page", () => ({ reloadPage: vi.fn() }));

const GONE = Object.assign(new Error("Loading chunk 7 failed.\n(error: https://x/_next/static/chunks/7.js)"), {
  name: "ChunkLoadError",
});

beforeEach(() => {
  window.sessionStorage.clear();
  vi.mocked(reloadPage).mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe("the error page", () => {
  it("loads a page of an older version again once; the second failure keeps the scene", () => {
    const reset = vi.fn();
    render(<ErrorPage error={GONE} reset={reset} />).unmount();
    expect(reloadPage).toHaveBeenCalledTimes(1);

    render(<ErrorPage error={GONE} reset={reset} />).unmount();
    expect(reloadPage).toHaveBeenCalledTimes(1);

    const { container } = render(<ErrorPage error={GONE} reset={reset} />);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // Drawing the same old page again cures nothing: the button loads it whole
    fireEvent.click(container.querySelector("button")!);
    expect(reloadPage).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();
  });

  it("keeps the scene and its retry for any other error", () => {
    const reset = vi.fn();
    const { container } = render(<ErrorPage error={new Error("boom")} reset={reset} />);
    fireEvent.click(container.querySelector("button")!);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reloadPage).not.toHaveBeenCalled();
  });
});

import "@testing-library/jest-dom/vitest";

/**
 * jsdom has no `matchMedia`; skylcn-ui's components (a Field's error, a list) ask it whether to
 * move less. No query matches here; a test about a query stubs its own.
 */
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  });
}

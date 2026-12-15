import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import RootLayout from "./layout";

const cookies = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "page-nonce" }),
  cookies: async () => cookies,
}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/font/google", () => ({
  Space_Grotesk: () => ({ variable: "sans" }),
  Space_Mono: () => ({ variable: "mono" }),
}));

/** Run the actual head scripts in document order, without React or the account menu. */
async function openPage(appTheme: unknown, saved: string, embed = "skyapp", session = true) {
  cookies.clear();
  if (embed) cookies.set("__Host-sky-account-embed", { value: embed });
  if (session) cookies.set("__Host-sky-account", { value: "fixture" });
  const html = renderToStaticMarkup(await RootLayout({ children: null }));
  const document = new DOMParser().parseFromString(html, "text/html");
  const view = Object.assign(new EventTarget(), { __SKYAPP_THEME__: appTheme });
  const preferences = new Map([["skylcn:theme", saved], ["skylcn:motion", "reduced"]]);
  const localStorage = { getItem: (key: string) => preferences.get(key), setItem: vi.fn() };
  const matchMedia = (query: string) => ({ matches: query === "(prefers-color-scheme: light)" });
  const window = Object.assign(view, { top: view, localStorage, matchMedia });
  for (const script of document.head.querySelectorAll("script")) {
    expect(script.nonce).toBe("page-nonce");
    runInNewContext(script.textContent, { document, window, localStorage, matchMedia });
  }
  return { window, document, root: document.documentElement, localStorage };
}

describe("theme before first paint", () => {
  it.each([["light", "dark"], ["dark", "system"]] as const)(
    "opens SkyApp in %s over a saved %s preference and follows later changes",
    async (initial, saved) => {
      const { window, root, localStorage } = await openPage(initial, saved);
      expect(root.dataset.theme).toBe(initial);
      window.__SKYAPP_THEME__ = initial === "dark" ? "light" : "dark";
      window.dispatchEvent(new Event("skyapp:themechange"));
      expect(root.dataset.theme).toBe(window.__SKYAPP_THEME__);
      expect(root.dataset.motion).toBe("reduced");
      expect(localStorage.setItem).not.toHaveBeenCalled();
    },
  );

  it("picks up changes on return and ignores invalid updates", async () => {
    const { window, document, root } = await openPage(undefined, "system");
    expect(root.dataset.theme).toBe("light");
    window.__SKYAPP_THEME__ = "dark";
    window.dispatchEvent(new Event("pageshow"));
    expect(root.dataset.theme).toBe("dark");
    window.__SKYAPP_THEME__ = "light";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.dataset.theme).toBe("light");
    for (const invalid of [undefined, "system", "DARK", " dark ", ["dark"], null]) {
      window.__SKYAPP_THEME__ = invalid;
      window.dispatchEvent(new Event("skyapp:themechange"));
      expect(root.dataset.theme).toBe("light");
    }
  });

  it.each([["", true], ["SkyApp", true], ["skyapp", false]] as const)(
    "ignores SkyApp outside an embedded session (mark %s, session %s)",
    async (embed, session) => {
      const { window, root } = await openPage("light", "dark", embed, session);
      window.dispatchEvent(new Event("skyapp:themechange"));
      expect(root.dataset.theme).toBe("dark");
    },
  );

  it("keeps the web theme for old versions and unrecognized values", async () => {
    expect((await openPage(undefined, "light")).root.dataset.theme).toBe("light");
    expect((await openPage("system", "dark")).root.dataset.theme).toBe("dark");
  });
});

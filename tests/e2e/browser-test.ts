import Axe from "@axe-core/playwright";
import { expect, test as base } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/**
 * A part of a page that was still waiting for data when the page started
 * arrives in a hidden element at the end of the body. React keeps it in a queue
 * (`$RB`) and moves it into its place up to 300 ms later, which can be after
 * the page has loaded. Until then the same text can be on the page twice, and a
 * text locator that finds both fails at once. Opening a page here also waits
 * until that queue is empty.
 */
async function everyPartInPlace(page: Page) {
  await expect.poll(
    // A page that is already on its way to another one has no answer; the next one is asked.
    () => page.evaluate(() => (window as { $RB?: unknown[] }).$RB?.length ?? 0).catch(() => "no answer"),
    { message: "parts of the page still to be moved into their place", intervals: [50] },
  ).toBe(0);
}

/**
 * Presses Escape once the focus is inside `layer` (a dialog or a menu). The
 * focus moves there a frame after it opens; until then the key goes to what is
 * underneath, and in a dialog over a form it closes the form as well.
 */
export async function escapeFrom(layer: Locator) {
  await expect.poll(() => layer.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await layer.page().keyboard.press("Escape");
}

/**
 * axe on a page that has its title. When the person moves inside the site, or
 * the page refreshes itself, Next.js takes the old `<title>` away and puts the
 * new one in a moment later. A page that never gets one still fails.
 */
export class AxeBuilder extends Axe {
  constructor(private readonly target: { page: Page }) {
    super(target);
  }

  override async analyze() {
    await expect(this.target.page).toHaveTitle(/\S/);
    return super.analyze();
  }
}

/** `page`, whose `goto` and `reload` end when every part of the page is in its place. */
export function settled(page: Page) {
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  page.goto = async (url, options) => {
    const response = await goto(url, options);
    // "commit" asks for the page before it has loaded
    if (options?.waitUntil !== "commit") await everyPartInPlace(page);
    return response;
  };
  page.reload = async (options) => {
    const response = await reload(options);
    await everyPartInPlace(page);
    return response;
  };
  return page;
}

/** The browser tests' `test`: its `page` is settled; a page a test opens itself goes through `settled`. */
export const test = base.extend({
  page: async ({ page }, provide) => {
    await provide(settled(page));
  },
});

export { expect };

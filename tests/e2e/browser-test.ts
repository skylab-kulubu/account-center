import { expect, test as base } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * A part of a page that was still waiting for data when the page started
 * arrives in a hidden element at the end of the body, and React moves it into
 * its place a moment after the page has loaded. Until then the same text can
 * be on the page twice, and a text locator that finds both fails at once.
 * Opening a page here also waits for that move.
 */
async function everyPartInPlace(page: Page) {
  await expect(page.locator('body > div[hidden][id^="S:"]')).toHaveCount(0);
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

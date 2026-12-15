import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PHONE_LAYOUT_QUERY } from "@/components/account-shell";

describe("phone layout breakpoint", () => {
  const css = readFileSync(resolve(process.cwd(), "src/app/account.css"), "utf8");
  const queries = [...css.matchAll(/@media ([^{]+)\{/g)].map(([, query]) => query!.trim());

  it("shows exactly one layout at every width, fractional ones included", () => {
    // `min-width: 769px` beside `max-width: 768px` matches neither at 768.5 px: both layouts show
    expect(queries.filter((query) => /min-width/.test(query))).toEqual([]);
    const wide = queries.filter((query) => query.startsWith("not "));
    expect(wide.length).toBeGreaterThan(0);
    for (const query of wide) expect(query).toBe(`not all and ${PHONE_LAYOUT_QUERY}`);
    expect(queries).toContain(PHONE_LAYOUT_QUERY);
  });
});

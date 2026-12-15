// @vitest-environment node

import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { automaticLoginTarget } from "@/lib/login-redirect";

/** The address a route file answers, as a pattern: groups dropped, `[parameter]` any one segment. */
function routePattern(file: string) {
  const segments = dirname(file).split("/").filter((segment) => segment !== "." && !segment.startsWith("("));
  return new RegExp(`^/${segments.map((segment) => (segment.startsWith("[") ? "[^/]+" : segment.replaceAll(".", "\\."))).join("/")}$`);
}

describe("browser tests' warm-up (tests/e2e/global-setup.ts)", () => {
  const withoutQuery = (address: string) => address.split("?")[0]!;
  // The code alone: its comments name addresses too
  const setup = readFileSync(resolve(process.cwd(), "tests/e2e/global-setup.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const erasureSetup = setup.slice(setup.indexOf("const erasurePages ="), setup.indexOf("export default async function globalSetup"));
  const mainSetup = setup.replace(erasureSetup, "");
  const addresses = (source: string) => [...source.matchAll(/["`](\/[^"`]*)["`]/g)].map(([, path]) => path!.replace(/\$\{.*\}/, "parameter"));
  const withSession = addresses(setup.slice(setup.indexOf("const authenticatedPages = ["), setup.indexOf("async function warmAuthenticatedPages")));
  const files = readdirSync(resolve(process.cwd(), "src/app"), { recursive: true, encoding: "utf8" })
    .filter((file) => /(?:^|\/)(?:page\.tsx|route\.ts)$/.test(file));

  it("asks for every route, so none is compiled while a test has a page open", () => {
    const warmed = addresses(mainSetup).map(withoutQuery);
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => !warmed.some((path) => routePattern(file).test(path)))).toEqual([]);
  });

  it("asks for the account pages with a session: without one the proxy redirects and nothing compiles", () => {
    const pages = files.filter((file) => file.startsWith("(account)/"));
    expect(pages.length).toBeGreaterThan(10);
    expect(pages.filter((file) => !withSession.some((path) => routePattern(file).test(path)))).toEqual([]);
  });

  it.each([
    { server: "main", source: mainSetup, posts: "mutations" },
    { server: "erasure", source: erasureSetup, posts: "erasureMutations" },
  ])("compiles the login page and session refresh POST on the $server server", ({ source, posts }) => {
    const logins = addresses(source).filter((address) => withoutQuery(address) === "/login");
    expect(logins).toHaveLength(1);
    // A plain /login would go straight to Keycloak, compiling nothing.
    expect(automaticLoginTarget(new URL(logins[0]!, "https://my.example").searchParams, false)).toBeNull();
    const start = source.indexOf(`const ${posts} = [`);
    expect(addresses(source.slice(start, source.indexOf("];", start)))).toContain("/api/auth/session/refresh");
  });
});

import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

async function configuredHeaders(path: string) {
  const response = await unstable_getResponseFromNextConfig({
    url: `https://my.yildizskylab.com${path}`,
    nextConfig,
  });
  return response.headers;
}

describe("configured response headers", () => {
  it.each([
    "/",
    "/security",
    "/api/health",
    "/internal/v1/x",
    "/.well-known",
    "/x/.well-known/assetlinks.json",
    "/_next/image?url=%2Fx.png&w=64&q=75",
    "/_next/static",
    "/_next/staticx/a.js",
    "/x/_next/static/chunks/a.js",
  ])(
    "forbid caching %s",
    async (path) => {
      const headers = await configuredHeaders(path);
      expect(headers.get("cache-control")).toBe("no-store");
      expect(headers.get("x-frame-options")).toBe("DENY");
    },
  );

  it.each(["/.well-known/assetlinks.json", "/.well-known/apple-app-site-association"])(
    "leave caching of %s to the route but keep the security headers",
    async (path) => {
      const headers = await configuredHeaders(path);
      expect(headers.get("cache-control")).toBeNull();
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("strict-transport-security")).toContain("max-age=63072000");
    },
  );

  // Next.js answers these itself with `public, max-age=31536000, immutable`
  // (content-hashed names); a configured no-store here would replace that.
  it.each(["/_next/static/chunks/app/page-0a1b2c3d.js", "/_next/static/css/0a1b2c3d.css", "/_next/static/media/x.woff2"])(
    "leave caching of the build asset %s to Next.js but keep the security headers",
    async (path) => {
      const headers = await configuredHeaders(path);
      expect(headers.get("cache-control")).toBeNull();
      expect(headers.get("x-content-type-options")).toBe("nosniff");
    },
  );

  it("sends no referrer from the invitation mail's decline page and keeps it out of indexes", async () => {
    const headers = await configuredHeaders("/davet/reddet");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(headers.get("cache-control")).toBe("no-store");
    expect((await configuredHeaders("/")).get("referrer-policy")).toBe("same-origin");
  });
});

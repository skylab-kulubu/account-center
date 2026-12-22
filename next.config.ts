import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // A development server keeps its lock inside its own build directory, so a
  // second `next dev` can only run beside the first one from another one. The
  // browser tests use it for the account-erasure server (a nested path, so it
  // stays inside the ignored `.next`); nothing else sets it and the build
  // directory stays `.next`.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // `next dev` disposes a route nobody has asked for in a minute (and that is
  // not among the last five) and compiles it again on the next request. The
  // browser tests compile every route once before they start
  // (`tests/e2e/global-setup.ts`); a rebuild in the middle of a run holds the
  // server and the CI runner's two cores long enough to push a page that a
  // test is waiting for past its timeout, so their servers keep every route
  // for the length of a run. Only `scripts/start-e2e-server.mjs` sets it.
  // For the same reason webpack's cache stays in memory there: a minute after
  // the last compilation webpack writes it to disk in one go, which held the
  // server for up to ten seconds in the middle of the tests.
  ...(process.env.E2E_KEEP_ROUTES_COMPILED === "1"
    ? {
        onDemandEntries: { maxInactiveAge: 60 * 60 * 1000 },
        webpack: (config: { cache: unknown }) => ({ ...config, cache: { type: "memory" } }),
      }
    : {}),
  allowedDevOrigins: ["127.0.0.1"],
  experimental: {
    // The proxy also runs for route handlers (request ID), so Next.js buffers
    // their request bodies; this caps the buffer just above the largest body a
    // route accepts (the club-profile picture upload, 5 MiB + framing). A body
    // past the cap reaches the route cut short and still fails its own limit
    // with 413. src/proxy-body-limit.test.ts keeps the two in step.
    proxyClientMaxBodySize: 6 * 1_024 * 1_024,
    // skylcn-ui exports every component from one entry point; without this the
    // client bundle carries all of them (Base UI, motion, the toast and date
    // pickers), not only the few a page renders.
    optimizePackageImports: ["@skylab-kulubu/skylcn-ui"],
  },
  output: "standalone",
  // Loaded from node_modules at run time: one copy of the OpenTelemetry API
  // shared with Next.js's own tracer, and the undici instrumentation's
  // module-hook dependencies kept out of the bundle.
  serverExternalPackages: ["@opentelemetry/api", "@opentelemetry/instrumentation-undici"],
  // The error pages the auth routes answer as plain HTML read the scenes' rules at run time
  // (src/server/error-scene-html.ts); the standalone build carries the file for them.
  outputFileTracingIncludes: {
    "/api/auth/*": ["./node_modules/@skylab-kulubu/skylcn-ui/dist/error-scenes/error-scene.css"],
  },
  poweredByHeader: false,
  async redirects() {
    return [
      // The v1 "Kişisel bilgiler" page became "Kimlik"; old links keep working.
      { source: "/personal-information", destination: "/identity", permanent: true },
      // Mails already sent link to these two pages by a Turkish address. Next.js answers a
      // redirect before the proxy runs, so a sign-in on the way returns to the page itself.
      { source: "/izinler", destination: "/permissions", permanent: true },
      { source: "/guvenlik", destination: "/security", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // A configured header here replaces the one a route sets, so the
      // app-association files under /.well-known keep their own short
      // public caching (and their 404s their own no-store). The build's
      // scripts and styles under /_next/static/ are named by their content and
      // hold nothing personal: Next.js serves them as
      // `public, max-age=31536000, immutable`, so a returning browser or
      // WebView loads them from its cache instead of downloading them again.
      {
        source: "/((?!\\.well-known/|_next/static/).*)",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      // The page of an invitation mail's decline link, whose address carries the
      // key after the `#`: no referrer to anyone, no search index.
      {
        source: "/davet/reddet",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;

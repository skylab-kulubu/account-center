import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE_PICTURE_ORIGIN } from "@/config/club-profile";
import { config, proxy } from "@/proxy";

describe("security proxy", () => {
  it("adds a unique, strict nonce policy to document responses", () => {
    const headers = { cookie: "__Host-sky-account=opaque-session" };
    const first = proxy(new NextRequest("https://my.yildizskylab.com/", { headers }));
    const second = proxy(new NextRequest("https://my.yildizskylab.com/security", { headers }));
    const firstPolicy = first.headers.get("content-security-policy");
    const secondPolicy = second.headers.get("content-security-policy");

    expect(firstPolicy).toContain("'strict-dynamic'");
    expect(firstPolicy).toContain("script-src 'self' 'nonce-");
    expect(firstPolicy).not.toEqual(secondPolicy);
  });

  it("allows inline style attributes only: scripts and style elements keep the nonce", () => {
    const policy = proxy(new NextRequest("https://my.yildizskylab.com/communication-preferences", {
      headers: { cookie: "__Host-sky-account=opaque-session" },
    })).headers.get("content-security-policy")!;
    const directives = new Map(policy.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name, sources] as const;
    }));

    // Base UI's hidden form inputs (skylcn Switch, Checkbox, Combobox) carry a "visually hidden" style attribute.
    expect(directives.get("style-src-attr")).toEqual(["'unsafe-inline'"]);
    expect(directives.get("style-src")).toEqual(["'self'", expect.stringMatching(/^'nonce-[A-Za-z0-9+/=]+'$/)]);
    // <style> elements fall back to style-src; scripts never run inline, not even from an attribute.
    expect(directives.has("style-src-elem")).toBe(false);
    expect(directives.has("script-src-attr")).toBe(false);
    expect(directives.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.match(/'unsafe-inline'/g)).toHaveLength(1);
  });

  it("allows images only from the same origin, inline data and the profile picture origin", () => {
    const headers = { cookie: "__Host-sky-account=opaque-session" };
    const policy = proxy(new NextRequest("https://my.yildizskylab.com/club-profile", { headers }))
      .headers.get("content-security-policy");

    expect(DEFAULT_PROFILE_PICTURE_ORIGIN).toBe("https://cdn.yildizskylab.com");
    expect(policy).toContain(`img-src 'self' data: blob: ${DEFAULT_PROFILE_PICTURE_ORIGIN};`);
    expect(policy).toContain("connect-src 'self'");
    expect(policy).not.toMatch(/connect-src[^;]*cdn\.yildizskylab\.com/);
  });

  it("takes the profile picture origin from PROFILE_PICTURE_ORIGIN when it is set", async () => {
    vi.stubEnv("PROFILE_PICTURE_ORIGIN", "https://media.yildizskylab.com");
    vi.resetModules();
    try {
      const { proxy: configuredProxy } = await import("@/proxy");
      const policy = configuredProxy(new NextRequest("https://my.yildizskylab.com/club-profile", {
        headers: { cookie: "__Host-sky-account=opaque-session" },
      })).headers.get("content-security-policy");
      expect(policy).toContain("img-src 'self' data: blob: https://media.yildizskylab.com;");
      expect(policy).not.toContain("cdn.yildizskylab.com");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("lets forms post only to this origin and the Keycloak origin of OIDC_ISSUER", async () => {
    vi.stubEnv("OIDC_ISSUER", "https://sso.sandbox.example/realms/e-skylab");
    vi.resetModules();
    try {
      const { proxy: configuredProxy } = await import("@/proxy");
      const policy = configuredProxy(new NextRequest("https://my.yildizskylab.com/security", {
        headers: { cookie: "__Host-sky-account=opaque-session" },
      })).headers.get("content-security-policy");
      expect(policy).toContain("form-action 'self' https://sso.sandbox.example;");
      expect(policy).not.toContain("e.yildizskylab.com");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("keeps the production Keycloak origin in form-action when OIDC_ISSUER is unset", async () => {
    vi.stubEnv("OIDC_ISSUER", "");
    vi.resetModules();
    try {
      const { proxy: configuredProxy } = await import("@/proxy");
      const policy = configuredProxy(new NextRequest("https://my.yildizskylab.com/security", {
        headers: { cookie: "__Host-sky-account=opaque-session" },
      })).headers.get("content-security-policy");
      expect(policy).toContain("form-action 'self' https://e.yildizskylab.com;");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("tells the page its own address, whatever the browser says it is", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/email?intent=add-personal&x=1", {
      headers: { cookie: "__Host-sky-account=opaque-session", "x-sky-return-to": "https://attacker.invalid/" },
    }));
    expect(response.headers.get("x-middleware-request-x-sky-return-to")).toBe("/email?intent=add-personal");
  });

  it("optimistically redirects a protected page without a session cookie", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/security"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://my.yildizskylab.com/login?returnTo=%2Fsecurity",
    );
  });

  it("carries the e-mail page's nudge intent into the login redirect", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/email?intent=add-personal"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://my.yildizskylab.com/login?returnTo=%2Femail%3Fintent%3Dadd-personal",
    );
  });

  it.each([
    ["/email?intent=unknown", "%2Femail"],
    ["/email?intent=add-personal&intent=make-personal-primary", "%2Femail"],
    ["/email?next=https://attacker.invalid&intent=make-personal-primary", "%2Femail%3Fintent%3Dmake-personal-primary"],
    ["/security?intent=add-personal&tab=x", "%2Fsecurity"],
  ])("keeps only the allow-listed query of %s in the login redirect", (path, returnTo) => {
    const response = proxy(new NextRequest(`https://my.yildizskylab.com${path}`));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`https://my.yildizskylab.com/login?returnTo=${returnTo}`);
  });

  it("carries a mail's preference row through the login redirect, without anything else", () => {
    const response = proxy(new NextRequest(
      "https://my.yildizskylab.com/communication-preferences?t=token&kategori=team%3Aabc%3Aduyuru&kanal=email",
    ));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://my.yildizskylab.com/login?returnTo=%2Fcommunication-preferences%3Fkanal%3Demail%26kategori%3Dteam%253Aabc%253Aduyuru",
    );
  });

  it.each([
    ["without a session", {}],
    ["with a session", { cookie: "__Host-sky-account=opaque-session" }],
  ])("sends core's Account center link on the root to the preferences screen %s", (_, headers) => {
    const response = proxy(new NextRequest(
      "https://my.yildizskylab.com/?kanal=email&kategori=club%3Ahaber&t=leaked",
      { headers },
    ));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://my.yildizskylab.com/communication-preferences?kanal=email&kategori=club%3Ahaber",
    );
    expect(response.headers.get("content-security-policy")).toContain("script-src 'self' 'nonce-");
  });

  it("leaves the root alone without a category", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/?kanal=email", {
      headers: { cookie: "__Host-sky-account=opaque-session" },
    }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("preserves the Event message switch from the root through the login redirect", () => {
    const origin = "https://my.yildizskylab.com";
    const root = proxy(new NextRequest(`${origin}/?kanal=email&kategori=event%3Amessages&t=unused`));
    const path = "/communication-preferences?kanal=email&kategori=event%3Amessages";
    expect(root.headers.get("location")).toBe(origin + path);
    const login = proxy(new NextRequest(origin + path));
    expect(login.headers.get("location")).toBe(`${origin}/login?returnTo=${encodeURIComponent(path)}`);
  });

  it("keeps the login page's notices public, with or without a session cookie", () => {
    const variants: Array<Record<string, string>> = [{}, { cookie: "__Host-sky-account=opaque-session" }];
    for (const headers of variants) {
      const response = proxy(new NextRequest("https://my.yildizskylab.com/login?loggedOut=1", { headers }));
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("keeps the receipt-backed deletion status page public after the account is blocked", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/account-deletion"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("keeps the invitation mail's decline page public and sends the invitations page through the login", () => {
    for (const headers of [{}, { cookie: "__Host-sky-account=opaque-session" }] as Record<string, string>[]) {
      const response = proxy(new NextRequest("https://my.yildizskylab.com/davet/reddet", { headers }));
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("location")).toBeNull();
    }
    expect(proxy(new NextRequest("https://my.yildizskylab.com/davetler")).headers.get("location"))
      .toBe("https://my.yildizskylab.com/login?returnTo=%2Fdavetler");
  });

  it.each([
    ["GET", `/handoff?code=${"p".repeat(43)}`],
    ["POST", "/v1/native-handoff"],
  ])("leaves the retired native handoff path %s %s to the router's 404 instead of the login page", (method, path) => {
    const response = proxy(new NextRequest(`https://my.yildizskylab.com${path}`, { method }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });
});

describe("internal paths", () => {
  const edgeHeaders = {
    "x-forwarded-for": "203.0.113.7",
    "x-forwarded-host": "my.yildizskylab.com",
    "x-forwarded-proto": "https",
    "x-real-ip": "203.0.113.7",
    forwarded: "for=203.0.113.7;proto=https",
  };

  it.each([
    ["GET", "/internal", {}],
    ["GET", "/internal/", {}],
    ["GET", "/internal/v1/x", {}],
    ["POST", "/internal/v1/native-handoff/redeem", {}],
    ["GET", "/internal/v1/x", edgeHeaders],
    ["POST", "/internal/v1/native-handoff/redeem", edgeHeaders],
    ["GET", "/internal/v1/x", { cookie: "__Host-sky-account=opaque-session" }],
    ["DELETE", "/internal/v1/x?next=/security", { ...edgeHeaders, cookie: "__Host-sky-account=opaque-session" }],
  ])("answers %s %s with a bare, uncached 404 before the session check", async (method, path, headers) => {
    const response = proxy(new NextRequest(`https://my.yildizskylab.com${path}`, { method, headers }));

    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it("only claims the /internal segment itself", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/internals"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://my.yildizskylab.com/login?returnTo=%2Finternals");
  });

  it.each([
    ["/internal", {}],
    ["/internal/v1/x", {}],
    ["/internal/v1/x", { "next-router-prefetch": "1" }],
    ["/internal/v1/x", { purpose: "prefetch" }],
  ])("runs for %s even on a prefetch request (%o)", (url, headers) => {
    expect(unstable_doesMiddlewareMatch({ config, url, headers })).toBe(true);
  });
});

describe("well-known paths", () => {
  it.each([
    "/.well-known/assetlinks.json",
    "/.well-known/apple-app-site-association",
    "/.well-known/security.txt",
    "/.well-known",
  ])("leaves %s to the app instead of the login page", (path) => {
    const response = proxy(new NextRequest(`https://my.yildizskylab.com${path}`));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });

  it("still redirects a look-alike path outside /.well-known", () => {
    const response = proxy(new NextRequest("https://my.yildizskylab.com/.well-knownx"));
    expect(response.status).toBe(307);
  });
});

describe("automatic login", () => {
  const hopCookie = "__Host-sky-account-login-hop";

  function login(path: string, headers: Record<string, string> = {}) {
    return proxy(new NextRequest(`https://my.yildizskylab.com${path}`, { headers }));
  }

  it("sends /login straight to the login route with the same returnTo and arms the loop guard", () => {
    const response = login("/login?returnTo=%2Fsessions");

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://my.yildizskylab.com/api/auth/login?returnTo=%2Fsessions",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'self' 'nonce-");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${hopCookie}=1`);
    expect(cookie).toMatch(/Max-Age=30/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
  });

  it("also skips the page for a stale session cookie the account layout sent back", () => {
    const response = login("/login", { cookie: "__Host-sky-account=stale" });

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://my.yildizskylab.com/api/auth/login?returnTo=%2F");
  });

  it("carries only an allow-listed query of returnTo", () => {
    const response = login(`/login?returnTo=${encodeURIComponent("/email?intent=add-personal&next=https://attacker.invalid")}`);

    expect(response.headers.get("location")).toBe(
      "https://my.yildizskylab.com/api/auth/login?returnTo=%2Femail%3Fintent%3Dadd-personal",
    );
  });

  it.each([
    "https://attacker.invalid/",
    "//attacker.invalid/sessions",
    "/\\attacker.invalid",
    "javascript:alert(1)",
    "/login",
    "/api/auth/login",
    "/unknown",
  ])("never redirects to %s: an unknown returnTo becomes the root", (returnTo) => {
    const response = login(`/login?returnTo=${encodeURIComponent(returnTo)}`);

    expect(response.headers.get("location")).toBe("https://my.yildizskylab.com/api/auth/login?returnTo=%2F");
  });

  it("treats a repeated returnTo as missing", () => {
    const response = login("/login?returnTo=%2Fsessions&returnTo=%2Fsecurity");

    expect(response.headers.get("location")).toBe("https://my.yildizskylab.com/api/auth/login?returnTo=%2F");
  });

  it.each([
    "/login?error=unavailable",
    "/login?error=invalid_request",
    "/login?error=anything&returnTo=%2Fsessions",
    "/login?loggedOut=1",
    "/login?sessionEnded=1",
  ])("renders %s: the page has a notice to show", (path) => {
    const response = login(path);

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("renders the page instead of hopping again while the loop guard lives", () => {
    const response = login("/login?returnTo=%2Fsessions", { cookie: `${hopCookie}=1` });

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });

  it("stops a round trip that keeps returning to /login after one automatic attempt", () => {
    // No session: the protected page sends the person to /login, which hops to the login route.
    const protectedPage = login("/security");
    const loginPage = new URL(protectedPage.headers.get("location")!);
    const firstHop = login(loginPage.pathname + loginPage.search);
    expect(firstHop.headers.get("location")).toBe(
      "https://my.yildizskylab.com/api/auth/login?returnTo=%2Fsecurity",
    );
    const guard = firstHop.cookies.get(hopCookie)?.value;
    expect(guard).toBe("1");

    // The callback "succeeds" but the session cannot be read, so the layout sends the person to /login again.
    const again = login("/login", { cookie: `__Host-sky-account=unreadable; ${hopCookie}=${guard}` });
    expect(again.headers.get("x-middleware-next")).toBe("1");
    expect(again.headers.get("location")).toBeNull();
  });

  it("makes a client-side navigation load /login as a document instead of following the redirect", async () => {
    const response = login("/login?returnTo=%2Fsessions&_rsc=abc", { rsc: "1" });

    expect(response.status).toBe(204);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it.each([
    ["Sec-Purpose", "prefetch;prerender"],
    ["Sec-Purpose", "prefetch"],
    ["Sec-Purpose", "Prefetch; anonymous-client-ip"],
    ["Purpose", "prefetch"],
  ])("never starts a login for a speculative %s: %s request", async (name, value) => {
    const response = login("/login?returnTo=%2Fsessions", { [name]: value });

    expect(response.status).toBe(204);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");

    // The real navigation afterwards still hops once.
    const navigation = login("/login?returnTo=%2Fsessions");
    expect(navigation.status).toBe(307);
    expect(navigation.headers.get("location")).toBe(
      "https://my.yildizskylab.com/api/auth/login?returnTo=%2Fsessions",
    );
  });

  it("keeps a prerendered notice page: only the automatic hop is held back", () => {
    const response = login("/login?loggedOut=1", { "Sec-Purpose": "prefetch;prerender" });

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it.each([
    ["/login", {}],
    ["/login?returnTo=%2Fsessions", {}],
  ])("runs for %s", (url, headers) => {
    expect(unstable_doesMiddlewareMatch({ config, url, headers })).toBe(true);
  });
});

describe("request ID", () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const session = { cookie: "__Host-sky-account=opaque-session" };

  function run(path: string, headers: Record<string, string> = {}, method = "GET") {
    return proxy(new NextRequest(`https://my.yildizskylab.com${path}`, { method, headers }));
  }

  it.each([
    ["a page", "/security", session],
    ["a login redirect", "/sessions", {}],
    ["the automatic login hop", "/login?returnTo=%2Fsessions", {}],
    ["an /internal 404", "/internal/v1/x", {}],
    ["a route handler", "/api/account/security", session],
  ])("keeps a well-formed incoming ID on %s and hands it on", (_label, path, headers) => {
    const response = run(path, { ...headers, "x-request-id": "edge-req.1_a" });

    expect(response.headers.get("x-request-id")).toBe("edge-req.1_a");
    if (response.headers.get("x-middleware-next") === "1") {
      expect(response.headers.get("x-middleware-request-x-request-id")).toBe("edge-req.1_a");
    }
  });

  it.each([
    ["missing", undefined],
    ["malformed", "req 1\"}"],
    ["too long", "x".repeat(129)],
  ])("replaces a %s ID with a fresh one, the same on the request and the response", (_label, value) => {
    const response = run("/api/account/security", value === undefined ? session : { ...session, "x-request-id": value });
    const id = response.headers.get("x-request-id");

    expect(id).toMatch(uuid);
    expect(response.headers.get("x-middleware-request-x-request-id")).toBe(id);
    expect(run("/api/account/security", session).headers.get("x-request-id")).not.toBe(id);
  });

  it("lets route handlers through untouched: no login redirect, no page policy", () => {
    for (const [method, path] of [
      ["GET", "/api/health"],
      ["GET", "/api/account/security"],
      ["POST", "/api/auth/backchannel-logout"],
      ["POST", "/api/account/club-profile/picture"],
    ] as const) {
      const response = run(path, {}, method);

      expect(response.headers.get("x-middleware-next"), path).toBe("1");
      expect(response.headers.get("location"), path).toBeNull();
      expect(response.headers.get("content-security-policy"), path).toBeNull();
      expect(response.headers.get("x-middleware-request-x-nonce"), path).toBeNull();
    }
  });

  it("gives the page the ID next to its nonce", () => {
    const response = run("/security", { ...session, "x-request-id": "req-7" });

    expect(response.headers.get("x-middleware-request-x-request-id")).toBe("req-7");
    expect(response.headers.get("x-middleware-request-x-nonce")).toBeTruthy();
  });

  it.each([
    ["/api/health", {}],
    ["/api/account/sessions", { "next-router-prefetch": "1" }],
    ["/api", {}],
  ])("runs for %s (%o)", (url, headers) => {
    expect(unstable_doesMiddlewareMatch({ config, url, headers })).toBe(true);
  });

  it.each(["/_next/static/chunks/app.js", "/favicon.ico", "/skylab.svg"])("still skips the static file %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
  });
});

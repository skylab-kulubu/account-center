import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { errorResponse, forbiddenResponse, problemResponse } from "@/server/error-response";

const request = new NextRequest("https://my.yildizskylab.com/api/account/inbox?cursor=gizli");

describe("error answers", () => {
  it("repeats `error` as `code` and leaves the rest of the answer alone", async () => {
    const response = errorResponse(
      { error: "rate_limited", detail: "Çok fazla deneme yaptın.", retryAfter: 12 },
      { status: 429, headers: { "Retry-After": "12" } },
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "rate_limited",
      detail: "Çok fazla deneme yaptın.",
      retryAfter: 12,
      code: "rate_limited",
    });
  });

  it("tells a malformed body from one that is too large", async () => {
    await expect(errorResponse({ error: "invalid_request" }, { status: 400 }).json())
      .resolves.toEqual({ error: "invalid_request", code: "request_malformed" });
    await expect(errorResponse({ error: "invalid_request" }, { status: 413 }).json())
      .resolves.toEqual({ error: "invalid_request", code: "request_too_large" });
  });

  it("keeps a code the caller names", async () => {
    await expect(errorResponse({ error: "invalid_request", code: "proof_expired" }, { status: 400 }).json())
      .resolves.toEqual({ error: "invalid_request", code: "proof_expired" });
  });

  it("answers a refused origin or CSRF proof with `forbidden`", async () => {
    const response = forbiddenResponse();
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "forbidden", code: "forbidden" });
  });

  it("names a problem without a code after the last part of its type", async () => {
    const response = problemResponse(request, {
      type: "https://my.yildizskylab.com/problems/inbox-item-not-found",
      title: "Bildirim bulunamadı",
      status: 404,
      detail: "Sayfayı yenile.",
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBeNull();
    await expect(response.json()).resolves.toEqual({
      type: "https://my.yildizskylab.com/problems/inbox-item-not-found",
      title: "Bildirim bulunamadı",
      status: 404,
      detail: "Sayfayı yenile.",
      instance: "/api/account/inbox",
      code: "inbox_item_not_found",
    });
  });

  it("keeps a problem's own code and its wait", async () => {
    const response = problemResponse(request, {
      type: "https://my.yildizskylab.com/problems/skypass-wallet-off",
      title: "Google Cüzdan kullanılamıyor",
      status: 503,
      detail: "",
      code: "skypass_google_wallet_off",
      retryAfterSeconds: 7,
    });
    expect(response.headers.get("retry-after")).toBe("7");
    await expect(response.json()).resolves.toMatchObject({ code: "skypass_google_wallet_off", retryAfterSeconds: 7 });
  });
});

/** Answers without a JSON body: the HTML error page, and paths that must look like they do not exist. */
const BODYLESS = [
  "src/proxy.ts",
  "src/server/error-scene-html.ts",
  "src/server/well-known/app-association.ts",
];

function sources(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => join(directory, name));
}

function property(node: ts.Node | undefined, name: string) {
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
  return node.properties.find((item) => item.name && ts.isIdentifier(item.name) && item.name.text === name);
}

/** A number, or a choice between two (`created ? 201 : 200`), that is below 400; any other expression may be an error. */
function succeeds(status: ts.Expression): boolean {
  if (ts.isConditionalExpression(status)) return succeeds(status.whenTrue) && succeeds(status.whenFalse);
  return ts.isNumericLiteral(status) && Number(status.text) < 400;
}

/** `Response.json(…)`, `NextResponse.json(…)` and `new (Next)Response(…)` that may answer 4xx or 5xx without a `code`. */
function answersWithoutCode(path: string, text: string) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const built = ts.isNewExpression(node) && /^(Next)?Response$/.test(node.expression.getText());
    const json = ts.isCallExpression(node) && /^(Next)?Response\.json$/.test(node.expression.getText());
    if (built || json) {
      const [body, init] = node.arguments ?? [];
      const status = property(init, "status");
      const mayFail = init !== undefined && (!ts.isObjectLiteralExpression(init) ||
        (status !== undefined && !(ts.isPropertyAssignment(status) && succeeds(status.initializer))));
      if (mayFail && !property(body, "code")) {
        found.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("error answers in the source", () => {
  it("recognises an error answer without a code", () => {
    const text = [
      'NextResponse.json({ error: "x" }, { status: 400 });',
      "new NextResponse(null, { status: 401 });",
      'NextResponse.json({ error: "x" }, { status });',
      "NextResponse.json(problem, init);",
      'NextResponse.json({ status: "not_ready", code: "not_ready" }, { status: 503 });',
      "NextResponse.json(payload);",
      "NextResponse.json(payload, { status: 201 });",
      "new NextResponse(null, { status: 204 });",
      "NextResponse.json(payload, { status: created ? 201 : 200 });",
      'NextResponse.json({ error: "x" }, { status: known ? 409 : 200 });',
    ].join("\n");
    expect(answersWithoutCode("x.ts", text)).toEqual(["x.ts:1", "x.ts:2", "x.ts:3", "x.ts:4", "x.ts:10"]);
  });

  it("every one carries a code; build it with `errorResponse` or `problemResponse`", () => {
    const paths = [...sources("src/app"), ...sources("src/server"), "src/proxy.ts"].filter((path) => !BODYLESS.includes(path));
    expect(paths.length).toBeGreaterThan(100);
    expect(paths.flatMap((path) => answersWithoutCode(path, readFileSync(path, "utf8")))).toEqual([]);
  });
});

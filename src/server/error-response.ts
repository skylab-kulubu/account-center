import "server-only";

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { noStore } from "@/server/auth/http";
import type { AccountProblem } from "@/server/keycloak-account/problem";

/**
 * Every error answer of the API carries `code`, the one field a client
 * branches on. The routes speak two dialects, and both keep their own fields:
 * `{ error, detail? }`, whose `code` is `error`, and RFC 9457 problems, whose
 * `code` is the last part of `type`. A caller that knows better passes `code`.
 */
type ErrorBody = { error: string; code?: string };

function codeOf({ error, code }: ErrorBody, status: number) {
  if (code) return code;
  if (error !== "invalid_request") return error;
  return status === 413 ? "request_too_large" : "request_malformed";
}

export function errorResponse(body: ErrorBody & Record<string, unknown>, init: { status: number; headers?: Record<string, string> }) {
  return noStore(NextResponse.json({ ...body, code: codeOf(body, init.status) }, init));
}

/** The answer to a wrong origin or CSRF proof. */
export function forbiddenResponse() {
  return errorResponse({ error: "forbidden" }, { status: 403 });
}

export function problemResponse(
  request: NextRequest,
  problem: AccountProblem & { code?: string; retryAfterSeconds?: number },
) {
  const code = problem.code ?? problem.type.slice(problem.type.lastIndexOf("/") + 1).replaceAll("-", "_");
  const response = noStore(NextResponse.json(
    { ...problem, code, instance: request.nextUrl.pathname },
    { status: problem.status, headers: { "content-type": "application/problem+json" } },
  ));
  if (problem.retryAfterSeconds !== undefined) response.headers.set("Retry-After", String(problem.retryAfterSeconds));
  return response;
}

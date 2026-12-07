import { describe, expect, it } from "vitest";
import { acceptedRequestId, requestIdFor } from "@/lib/request-id";

describe("request ID", () => {
  it.each(["a", "req-1", "A.b_c-9", "x".repeat(128), "0b7d6c2e-1f7a-4c1e-9c43-1a2b3c4d5e6f"])(
    "accepts %s",
    (value) => {
      expect(acceptedRequestId(value)).toBe(value);
      expect(requestIdFor(value)).toBe(value);
    },
  );

  it.each([
    ["empty", ""],
    ["too long", "x".repeat(129)],
    ["a space", "req 1"],
    ["a line break", "req-1\n{\"level\":\"error\"}"],
    ["a quote", "req\"1"],
    ["a slash", "req/1"],
    ["non-ASCII", "istek-ğ"],
    ["missing", null],
    ["undefined", undefined],
  ])("replaces a value with %s", (_label, value) => {
    expect(acceptedRequestId(value)).toBeUndefined();
    const generated = requestIdFor(value);
    expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(requestIdFor(value)).not.toBe(generated);
  });
});

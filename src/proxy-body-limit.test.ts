import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { CLUB_PROFILE_PICTURE_MAX_BYTES } from "@/config/club-profile";
import { PICTURE_BODY_OVERHEAD_BYTES } from "@/server/club-profile/http";

describe("proxied request bodies", () => {
  it("buffers at least the largest body a route accepts, and not the 10 MB default", () => {
    const limit = nextConfig.experimental?.proxyClientMaxBodySize;

    expect(typeof limit).toBe("number");
    expect(limit as number).toBeGreaterThanOrEqual(CLUB_PROFILE_PICTURE_MAX_BYTES + PICTURE_BODY_OVERHEAD_BYTES);
    expect(limit as number).toBeLessThan(10 * 1_024 * 1_024);
  });
});

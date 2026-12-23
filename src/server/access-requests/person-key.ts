import "server-only";

import { createHash } from "node:crypto";

/** The subject is a random UUID, so its digest names the person to nobody. */
export function personKey(subject: string) {
  return createHash("sha256").update(`account-center:access-request-draft:v1:${subject}`, "utf8").digest("base64url");
}

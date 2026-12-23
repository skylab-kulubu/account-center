import {
  createCipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import pg from "pg";
import Redis from "ioredis";

const accountAccessIssuer = "https://e.yildizskylab.com/realms/e-skylab";
const accountAccessContractKey = "skylab:account-access:v1:contract";
const accountAccessContractValue = "sha256(iss\\0sub);marker=1;ttl=none";

function accountAccessMarkerKey(subject: string) {
  const digest = createHash("sha256")
    .update(`${accountAccessIssuer}\0${subject}`, "utf8")
    .digest("hex");
  return `skylab:account-access:v1:blocked:${digest}`;
}

function testDatabaseUrl() {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("DATABASE_URL is required for authenticated E2E tests.");
  const url = new URL(value);
  if (
    !["127.0.0.1", "localhost", "::1"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  ) {
    throw new Error("Authenticated E2E sessions are restricted to a loopback _test database.");
  }
  return value;
}

function encryptionKey() {
  const value = process.env.TOKEN_ENCRYPTION_KEY;
  if (!value) throw new Error("TOKEN_ENCRYPTION_KEY is required for authenticated E2E tests.");
  const key = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (key.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must decode to 32 bytes.");
  return key;
}

function accessRedis() {
  const host = process.env.ACCOUNT_ACCESS_REDIS_HOST;
  const port = Number(process.env.ACCOUNT_ACCESS_REDIS_PORT);
  const username = process.env.ACCOUNT_ACCESS_REDIS_USERNAME;
  const password = process.env.ACCOUNT_ACCESS_REDIS_PASSWORD;
  const database = Number(process.env.ACCOUNT_ACCESS_REDIS_DATABASE);
  if (
    process.env.ACCOUNT_ACCESS_GATE_MODE !== "enforce" ||
    !host || !["127.0.0.1", "localhost", "::1"].includes(host) ||
    !Number.isSafeInteger(port) || !username || !password || database !== 15
  ) {
    throw new Error("Authenticated E2E gate writes are restricted to loopback database 15.");
  }
  return new Redis({
    host,
    port,
    username,
    password,
    db: database,
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
}

async function writeGate(operation: (redis: Redis) => Promise<void>) {
  const redis = accessRedis();
  try {
    await redis.connect();
    await operation(redis);
  } finally {
    redis.disconnect();
  }
}

export async function ensureAccessGateContract() {
  await writeGate(async (redis) => {
    await redis.set(accountAccessContractKey, accountAccessContractValue);
  });
}

export async function setSubjectGateMarker(subject: string, value: string) {
  await writeGate(async (redis) => {
    await redis.set(accountAccessMarkerKey(subject), value);
  });
}

/** The AES-256-GCM envelope `AesGcmSecretCipher` writes, built with the same key and associated data. */
function encryptedFixture(value: unknown, associatedData: string) {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(associatedData, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return JSON.stringify({
    v: 1,
    kid: createHash("sha256").update(key).digest("base64url").slice(0, 12),
    iv: iv.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  });
}

function encryptedTokenFixture(
  sessionId: string,
  tokenCanaries: { accessToken: string; refreshToken?: string; idToken: string },
) {
  return encryptedFixture({ ...tokenCanaries, tokenType: "bearer" }, `session:${sessionId}`);
}

/**
 * An unsigned but contract-shaped Account Center user token for `subject`:
 * the BFF validates claims only (issuer, subject, client, scope, exact
 * audience set, Account REST roles, expiry) before forwarding the bearer to
 * the loopback mock core, so the signature can be random. `sid` is the
 * Keycloak session a sudo token must name for core to accept it.
 */
function contractShapedAccessToken(subject: string, sid: string, skynotify = false) {
  const base64url = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1_000);
  const header = base64url({ alg: "RS256", typ: "JWT" });
  const payload = base64url({
    iss: process.env.OIDC_ISSUER ?? accountAccessIssuer,
    sub: subject,
    sid,
    azp: process.env.OIDC_CLIENT_ID ?? "account-center",
    scope: "openid",
    // The skynotify audience comes with e-skylab-keycloak's iletişim-servisi 04 (Bildirimlerim).
    aud: skynotify ? ["account", "core", "skynotify"] : ["account", "core"],
    resource_access: { account: { roles: ["manage-account", "view-profile"] } },
    iat: issuedAt,
    exp: issuedAt + 60 * 60,
  });
  return `${header}.${payload}.${randomBytes(32).toString("base64url")}`;
}

function base64urlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/**
 * An unsigned but contract-shaped ID token (`aud` exactly the client,
 * matching subject, non-empty `sid`, integer `auth_time`). `authenticatedAt`
 * is the signed login time; account deletion no longer reads it, which the
 * deletion spec proves with a login an hour old.
 */
function contractShapedIdToken(subject: string, sid: string, authenticatedAt: Date) {
  const issuedAt = Math.floor(Date.now() / 1_000);
  return [
    base64urlJson({ alg: "RS256", typ: "JWT" }),
    base64urlJson({
      iss: process.env.OIDC_ISSUER ?? accountAccessIssuer,
      sub: subject,
      aud: process.env.OIDC_CLIENT_ID ?? "account-center",
      sid,
      auth_time: Math.floor(authenticatedAt.getTime() / 1_000),
      iat: issuedAt,
      exp: issuedAt + 60 * 60,
    }),
    randomBytes(32).toString("base64url"),
  ].join(".");
}

/**
 * A contract-shaped sky-account sudo token (`docs/sky-account-api.md`): the
 * claims core checks on the self-delete intake, with the K3e audience set.
 * Keycloak signs it `HS512` with a key that never leaves the realm, so the
 * signature is random here as well; the BFF treats the token as opaque.
 */
export function contractShapedSudoToken(
  subject: string,
  sid: string,
  expiresAt: Date,
  claims: Record<string, unknown> = {},
) {
  const issuedAt = Math.floor(Date.now() / 1_000);
  return [
    base64urlJson({ alg: "HS512", typ: "JWT", kid: "e2e-hmac" }),
    base64urlJson({
      typ: "sky-sudo",
      iss: process.env.OIDC_ISSUER ?? accountAccessIssuer,
      sub: subject,
      sid,
      azp: process.env.OIDC_CLIENT_ID ?? "account-center",
      aud: ["sky-account", "core"],
      amr: ["pwd"],
      jti: randomUUID(),
      iat: issuedAt,
      nbf: issuedAt,
      exp: Math.floor(expiresAt.getTime() / 1_000),
      ...claims,
    }),
    randomBytes(32).toString("base64url"),
  ].join(".");
}

/**
 * Records a Sudo mode proof for a seeded session. With `sudoToken` it is the
 * grant a password proof leaves; without one it is the Microsoft fallback
 * whose sky-account call could not issue a token (`reauth`, token-less),
 * which `my.`-local gates accept but nothing that sends `X-Sky-Sudo` does.
 */
export async function seedSudoProof(
  sessionId: string,
  options: { expiresAt?: Date; sudoToken?: string } = {},
) {
  const expiresAt = options.expiresAt ?? new Date(Date.now() + 5 * 60 * 1_000);
  const envelope = options.sudoToken
    ? { sudoToken: options.sudoToken, method: "password" }
    : { sudoToken: null, method: "reauth" };
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query(
      "UPDATE account_sessions SET sudo_token_ciphertext = $2, sudo_expires_at = $3 WHERE id = $1",
      [sessionId, encryptedFixture(envelope, `session:${sessionId}:sudo`), expiresAt],
    );
  } finally {
    await client.end();
  }
  return { expiresAt };
}

export async function seedAuthenticatedSession(
  label: string,
  options: {
    /** Another session of a person seeded before. */
    subject?: string;
    includeRefreshToken?: boolean;
    contractToken?: boolean;
    /** The contract token also names skynotify (the inbox, iletişim-servisi 04 and 07). */
    skynotifyAudience?: boolean;
    /** When set, the stored ID token is contract-shaped and signs this authentication time. */
    idTokenAuthenticatedAt?: Date;
  } = {},
) {
  await ensureAccessGateContract();
  const sessionId = randomUUID();
  const subject = options.subject ?? `e2e-${label}-${sessionId}`;
  const handle = randomBytes(32).toString("base64url");
  const keycloakSid = `e2e-sid-${sessionId}`;
  const generatedCanaries = {
    accessToken: options.contractToken
      ? contractShapedAccessToken(subject, keycloakSid, options.skynotifyAudience)
      : `e2e-access-${randomBytes(16).toString("base64url")}`,
    refreshToken: `e2e-refresh-${randomBytes(16).toString("base64url")}`,
    idToken: options.idTokenAuthenticatedAt
      ? contractShapedIdToken(subject, keycloakSid, options.idTokenAuthenticatedAt)
      : `e2e-id-${randomBytes(16).toString("base64url")}`,
  };
  const tokenCanaries = {
    accessToken: generatedCanaries.accessToken,
    idToken: generatedCanaries.idToken,
    ...(options.includeRefreshToken
      ? { refreshToken: generatedCanaries.refreshToken }
      : {}),
  };
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO account_sessions
        (id, subject, keycloak_sid, handle_hash, token_ciphertext, created_at, rotated_at,
         last_seen_at, idle_expires_at, absolute_expires_at)
       VALUES
        ($1, $2, $3, $4, $5, now(), now() - interval '20 minutes', now(),
         now() + interval '30 minutes', now() + interval '8 hours')`,
      [
        sessionId,
        subject,
        keycloakSid,
        createHash("sha256").update(handle, "utf8").digest(),
        encryptedTokenFixture(sessionId, tokenCanaries),
      ],
    );
  } finally {
    await client.end();
  }
  return { sessionId, subject, keycloakSid, handle, tokenCanaries: Object.values(tokenCanaries) };
}

export async function sessionExists(sessionId: string) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const result = await client.query("SELECT 1 FROM account_sessions WHERE id = $1", [sessionId]);
    return result.rowCount === 1;
  } finally {
    await client.end();
  }
}

export async function sessionState(sessionId: string) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const result = await client.query<{
      last_seen_at: Date;
      idle_expires_at: Date;
      revoked_at: Date | null;
      sudo_expires_at: Date | null;
    }>(
      "SELECT last_seen_at, idle_expires_at, revoked_at, sudo_expires_at FROM account_sessions WHERE id = $1",
      [sessionId],
    );
    return result.rows[0] ?? null;
  } finally {
    await client.end();
  }
}

function sessionHmacKey() {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is required for authenticated E2E tests.");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(`${normalized}${"=".repeat((4 - (normalized.length % 4)) % 4)}`, "base64");
}

/** The session-bound CSRF proof the BFF issues for `sessionId` (`src/server/auth/crypto.ts`). */
export function csrfTokenFor(sessionId: string) {
  return createHmac("sha256", sessionHmacKey()).update(`account-center:csrf:v1:${sessionId}`, "utf8").digest("base64url");
}

/** The K4c nudges stored as dismissed for `subject`, read by its HMAC like the BFF stores them. */
export async function noticeDismissalsOf(subject: string) {
  const digest = createHmac("sha256", sessionHmacKey())
    .update("account-center:notice-dismissal-subject:v1:", "utf8")
    .update(subject, "utf8")
    .digest();
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const result = await client.query<{ notice: string }>(
      "SELECT notice FROM account_notice_dismissals WHERE subject_digest = $1 ORDER BY notice",
      [digest],
    );
    return result.rows.map((row) => row.notice);
  } finally {
    await client.end();
  }
}

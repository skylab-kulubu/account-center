import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PostgresBackchannelLogoutRepository,
  PostgresOidcTransactionRepository,
  PostgresRateLimitRepository,
  PostgresSessionRepository,
} from "@/server/auth/postgres-repositories";
import { isolatedSchema } from "@/test/isolated-schema";

const databaseUrl = process.env.TEST_DATABASE_URL;
const databaseDescribe = databaseUrl ? describe : describe.skip;

databaseDescribe("PostgreSQL authentication repositories", () => {
  const database = isolatedSchema(databaseUrl, "account_auth_repositories_test");
  const pool = database.pool;

  beforeAll(async () => {
    // This schema skips 0008, the state between deploying a build and running it (0009, additive,
    // is applied: prune-auth reads its table); the post-0008 schema is tested below in a schema of its own.
    await database.create();
    for (const migrationName of [
      "0001_bff_web_sessions.sql",
      "0002_auth_security_controls.sql",
      "0003_native_handoff.sql",
      "0004_account_action_results.sql",
      "0005_account_deletion_intents.sql",
      "0006_account_sudo.sql",
      "0007_account_deletion_confirmations.sql",
      "0009_account_notice_dismissals.sql",
      "0010_account_session_rotation_salt.sql",
    ]) {
      const migration = await readFile(resolve(process.cwd(), "migrations", migrationName), "utf8");
      await pool.query(migration);
    }
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE account_deletion_confirmations, account_deletion_intents, account_oidc_transactions, account_action_results, account_sessions, account_backchannel_logout_replays, account_auth_rate_limits, account_notice_dismissals",
    );
  });

  afterAll(async () => {
    await database.drop();
  });

  it("atomically consumes one matching browser-bound transaction", async () => {
    const repository = new PostgresOidcTransactionRepository(pool);
    const stateHash = Buffer.alloc(32, 1);
    const bindingHash = Buffer.alloc(32, 2);
    await repository.insert({
      id: "11111111-1111-4111-8111-111111111111",
      stateHash,
      browserBindingHash: bindingHash,
      payloadCiphertext: "encrypted",
      createdAt: new Date("2026-09-20T00:00:00Z"),
      expiresAt: new Date("2026-09-20T00:05:00Z"),
    });

    await expect(
      repository.consume(stateHash, Buffer.alloc(32, 3), new Date("2026-09-20T00:00:30Z")),
    ).resolves.toBeNull();

    const [first, replay] = await Promise.all([
      repository.consume(stateHash, bindingHash, new Date("2026-09-20T00:00:30Z")),
      repository.consume(stateHash, bindingHash, new Date("2026-09-20T00:00:30Z")),
    ]);
    expect([first, replay].filter(Boolean)).toHaveLength(1);
    expect(first ?? replay).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      payloadCiphertext: "encrypted",
    });
  });

  /** A stand-in for SessionManager's derivation: the successor's hash is a function of the handle and the salt. */
  const successorOf = (handle: Buffer) => (salt: Buffer) => createHash("sha256").update(handle).update(salt).digest();

  async function rotatingSession(repository: PostgresSessionRepository, id: string, handle: Buffer) {
    await repository.insert({
      id,
      subject: `rotation-${id.slice(0, 4)}`,
      keycloakSid: `rotation-${id.slice(0, 4)}-sid`,
      handleHash: handle,
      tokenCiphertext: "encrypted",
      createdAt: new Date("2026-09-20T00:00:00Z"),
      rotatedAt: new Date("2026-09-20T00:00:00Z"),
      lastSeenAt: new Date("2026-09-20T00:00:00Z"),
      idleExpiresAt: new Date("2026-09-20T00:30:00Z"),
      absoluteExpiresAt: new Date("2026-09-20T08:00:00Z"),
    });
    return (presented: Buffer, now: string, salt: Buffer, allowRotation = true) => repository.useHandle({
      handleHash: presented,
      newRotationSalt: salt,
      successorHash: successorOf(presented),
      now: new Date(now),
      idleTtlSeconds: 1_800,
      rotateAfterSeconds: 900,
      previousHandleGraceSeconds: 30,
      allowRotation,
    });
  }

  it("hands a lost Set-Cookie's successor out again to the previous handle, changing nothing in the row", async () => {
    const repository = new PostgresSessionRepository(pool);
    const original = Buffer.alloc(32, 21);
    const use = await rotatingSession(repository, "88888888-8888-4888-8888-888888888888", original);
    const first = await use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 1));
    expect(first).toMatchObject({ rotated: true, rotationSalt: Buffer.alloc(16, 1) });
    const successor = successorOf(original)(Buffer.alloc(16, 1));

    const recovery = await use(original, "2026-09-20T00:20:01Z", Buffer.alloc(16, 2));
    expect(recovery).toMatchObject({ rotated: true, rotationSalt: Buffer.alloc(16, 1) });
    await expect(use(successor, "2026-09-20T00:20:02Z", Buffer.alloc(16, 3), false)).resolves.not.toBeNull();
    // The second salt was never used: no row holds its successor.
    await expect(use(successorOf(original)(Buffer.alloc(16, 2)), "2026-09-20T00:20:02Z", Buffer.alloc(16, 4), false)).resolves.toBeNull();
    // The previous handle keeps its first expiry (00:20:30), however often it recovers.
    await expect(use(original, "2026-09-20T00:20:31Z", Buffer.alloc(16, 5), false)).resolves.toBeNull();
  });

  it("gives two rotating requests that carry the same current handle at once the same successor (normal rotation, two tabs)", async () => {
    const repository = new PostgresSessionRepository(pool);
    const original = Buffer.alloc(32, 31);
    const use = await rotatingSession(repository, "99999999-9999-4999-8999-999999999999", original);
    const [a, b] = await Promise.all([
      use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 11)),
      use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 12)),
    ]);
    if (!a || !b || "proofRejected" in a || "proofRejected" in b) throw new Error("both requests should pass");
    expect(a.rotated && b.rotated).toBe(true);
    // Whichever took the row first, both answers carry its salt: one successor, one cookie.
    expect(a.rotationSalt).toEqual(b.rotationSalt);
    await expect(use(successorOf(original)(a.rotationSalt!), "2026-09-20T00:20:01Z", Buffer.alloc(16, 13), false)).resolves.not.toBeNull();
    // The losing salt was never written: its successor opens nothing.
    const losingSalt = a.rotationSalt!.equals(Buffer.alloc(16, 11)) ? Buffer.alloc(16, 12) : Buffer.alloc(16, 11);
    await expect(use(successorOf(original)(losingSalt), "2026-09-20T00:20:01Z", Buffer.alloc(16, 14), false)).resolves.toBeNull();
    // Exactly one rotation: the previous slot still holds the original, not a first successor.
    const row = await pool.query<{ previous_handle_hash: Buffer; rotation_salt: Buffer }>(
      "SELECT previous_handle_hash, rotation_salt FROM account_sessions WHERE id = $1",
      ["99999999-9999-4999-8999-999999999999"],
    );
    expect(row.rows[0]?.previous_handle_hash).toEqual(original);
    expect(row.rows[0]?.rotation_salt).toEqual(a.rotationSalt);
  });

  it("keeps a delivered successor that has not carried a request yet when a late old request comes", async () => {
    const repository = new PostgresSessionRepository(pool);
    const original = Buffer.alloc(32, 41);
    const use = await rotatingSession(repository, "aaaaaaaa-9999-4999-8999-999999999999", original);
    await use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 21));
    const delivered = successorOf(original)(Buffer.alloc(16, 21));
    const late = await use(original, "2026-09-20T00:20:10Z", Buffer.alloc(16, 22));
    expect(late).toMatchObject({ rotated: true, rotationSalt: Buffer.alloc(16, 21) });
    await expect(use(delivered, "2026-09-20T00:20:11Z", Buffer.alloc(16, 23), false)).resolves.not.toBeNull();
  });

  it("falls back to a fresh rotation, keeping the current handle as the previous one, for a row an older image rotated", async () => {
    const repository = new PostgresSessionRepository(pool);
    const original = Buffer.alloc(32, 51);
    const oldImageHandle = Buffer.alloc(32, 52);
    const use = await rotatingSession(repository, "bbbbbbbb-9999-4999-8999-999999999999", original);
    // An older image's rotation: random current handle, no salt written.
    await pool.query(
      `UPDATE account_sessions
          SET previous_handle_hash = handle_hash, previous_handle_expires_at = $2, handle_hash = $3, rotated_at = $4
        WHERE id = $1`,
      ["bbbbbbbb-9999-4999-8999-999999999999", new Date("2026-09-20T00:20:30Z"), oldImageHandle, new Date("2026-09-20T00:20:00Z")],
    );
    const fresh = await use(original, "2026-09-20T00:20:05Z", Buffer.alloc(16, 31));
    expect(fresh).toMatchObject({ rotated: true, rotationSalt: Buffer.alloc(16, 31) });
    await expect(use(oldImageHandle, "2026-09-20T00:20:06Z", Buffer.alloc(16, 32), false)).resolves.not.toBeNull();
    await expect(use(successorOf(original)(Buffer.alloc(16, 31)), "2026-09-20T00:20:06Z", Buffer.alloc(16, 33), false)).resolves.not.toBeNull();
  });

  it("falls back to a fresh rotation for a stale salt (new image rotated, an older image rotated again, the new image is back)", async () => {
    const repository = new PostgresSessionRepository(pool);
    const id = "cccccccc-9999-4999-8999-999999999999";
    const original = Buffer.alloc(32, 56);
    const oldImageHandle = Buffer.alloc(32, 57);
    const use = await rotatingSession(repository, id, original);
    await use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 41));
    const derived = successorOf(original)(Buffer.alloc(16, 41));
    // The older image rotates the derived handle away and leaves the salt as it was.
    await pool.query(
      `UPDATE account_sessions
          SET previous_handle_hash = handle_hash, previous_handle_expires_at = $2, handle_hash = $3, rotated_at = $4
        WHERE id = $1`,
      [id, new Date("2026-09-20T00:35:30Z"), oldImageHandle, new Date("2026-09-20T00:35:00Z")],
    );
    const fresh = await use(derived, "2026-09-20T00:35:05Z", Buffer.alloc(16, 42));
    expect(fresh).toMatchObject({ rotated: true, rotationSalt: Buffer.alloc(16, 42) });
    // The stale salt's successor of the presented handle was never stored.
    await expect(use(successorOf(derived)(Buffer.alloc(16, 41)), "2026-09-20T00:35:06Z", Buffer.alloc(16, 43), false)).resolves.toBeNull();
    await expect(use(oldImageHandle, "2026-09-20T00:35:06Z", Buffer.alloc(16, 44), false)).resolves.not.toBeNull();
    await expect(use(successorOf(derived)(Buffer.alloc(16, 42)), "2026-09-20T00:35:06Z", Buffer.alloc(16, 45), false)).resolves.not.toBeNull();
    const row = await pool.query<{ previous_handle_hash: Buffer; rotation_salt: Buffer }>(
      "SELECT previous_handle_hash, rotation_salt FROM account_sessions WHERE id = $1",
      [id],
    );
    expect(row.rows[0]?.previous_handle_hash).toEqual(oldImageHandle);
    expect(row.rows[0]?.rotation_salt).toEqual(Buffer.alloc(16, 42));
  });

  it("revokes a live session only for its previous handle after the window (reuse detection)", async () => {
    const repository = new PostgresSessionRepository(pool);
    const id = "dddddddd-9999-4999-8999-999999999999";
    const original = Buffer.alloc(32, 58);
    const use = await rotatingSession(repository, id, original);
    await use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 46));
    const successor = successorOf(original)(Buffer.alloc(16, 46));
    const revokedAt = async () => (await pool.query<{ revoked_at: Date | null }>(
      "SELECT revoked_at FROM account_sessions WHERE id = $1",
      [id],
    )).rows[0]?.revoked_at ?? null;

    // Inside the window, the current handle and an unknown handle revoke nothing.
    await expect(repository.revokeOnExpiredPreviousHandle(original, new Date("2026-09-20T00:20:29Z"))).resolves.toBe(false);
    await expect(repository.revokeOnExpiredPreviousHandle(successor, new Date("2026-09-20T00:21:00Z"))).resolves.toBe(false);
    await expect(repository.revokeOnExpiredPreviousHandle(Buffer.alloc(32, 59), new Date("2026-09-20T00:21:00Z"))).resolves.toBe(false);
    expect(await revokedAt()).toBeNull();

    // The window ends at 00:20:30: from then the previous handle revokes the session, once.
    await expect(repository.revokeOnExpiredPreviousHandle(original, new Date("2026-09-20T00:20:30Z"))).resolves.toBe(true);
    expect(await revokedAt()).toEqual(new Date("2026-09-20T00:20:30Z"));
    await expect(repository.revokeOnExpiredPreviousHandle(original, new Date("2026-09-20T00:21:00Z"))).resolves.toBe(false);
    expect(await revokedAt()).toEqual(new Date("2026-09-20T00:20:30Z"));
    await expect(use(successor, "2026-09-20T00:21:00Z", Buffer.alloc(16, 47), false)).resolves.toBeNull();
  });

  it("does not revoke an ended session, nor for a handle older than the previous one", async () => {
    const repository = new PostgresSessionRepository(pool);
    const id = "eeeeeeee-9999-4999-8999-999999999999";
    const original = Buffer.alloc(32, 60);
    const use = await rotatingSession(repository, id, original);
    await use(original, "2026-09-20T00:20:00Z", Buffer.alloc(16, 48));
    const second = successorOf(original)(Buffer.alloc(16, 48));
    await use(second, "2026-09-20T00:40:00Z", Buffer.alloc(16, 49));
    // The original is two rotations old: no row knows it any more.
    await expect(repository.revokeOnExpiredPreviousHandle(original, new Date("2026-09-20T00:41:00Z"))).resolves.toBe(false);
    // The idle deadline (01:10) has passed: the session is over, nothing to revoke.
    await expect(repository.revokeOnExpiredPreviousHandle(second, new Date("2026-09-20T01:10:00Z"))).resolves.toBe(false);
    const row = await pool.query<{ revoked_at: Date | null }>("SELECT revoked_at FROM account_sessions WHERE id = $1", [id]);
    expect(row.rows[0]?.revoked_at).toBeNull();
  });

  it("resolves a candidate without touching it and revokes every subject session from a trusted session id", async () => {
    const repository = new PostgresSessionRepository(pool);
    const handle = Buffer.alloc(32, 61);
    const originalLastSeen = new Date("2026-09-20T00:05:00Z");
    await repository.insert({
      id: "61616161-6161-4616-8616-616161616161",
      subject: "blocked-subject",
      keycloakSid: "blocked-sid-one",
      handleHash: handle,
      tokenCiphertext: "encrypted-one",
      createdAt: new Date("2026-09-20T00:00:00Z"),
      rotatedAt: new Date("2026-09-20T00:00:00Z"),
      lastSeenAt: originalLastSeen,
      idleExpiresAt: new Date("2026-09-20T00:30:00Z"),
      absoluteExpiresAt: new Date("2026-09-20T08:00:00Z"),
    });
    await repository.insert({
      id: "62626262-6262-4626-8626-626262626262",
      subject: "blocked-subject",
      keycloakSid: "blocked-sid-two",
      handleHash: Buffer.alloc(32, 62),
      tokenCiphertext: "encrypted-two",
      createdAt: new Date("2026-09-20T00:00:00Z"),
      rotatedAt: new Date("2026-09-20T00:00:00Z"),
      lastSeenAt: originalLastSeen,
      idleExpiresAt: new Date("2026-09-20T00:30:00Z"),
      absoluteExpiresAt: new Date("2026-09-20T08:00:00Z"),
    });

    await expect(repository.findByHandle(
      handle,
      new Date("2026-09-20T00:10:00Z"),
    )).resolves.toMatchObject({ subject: "blocked-subject", lastSeenAt: originalLastSeen });
    const before = await pool.query(
      "SELECT last_seen_at, idle_expires_at FROM account_sessions WHERE id = $1",
      ["61616161-6161-4616-8616-616161616161"],
    );
    expect(before.rows[0]?.last_seen_at).toEqual(originalLastSeen);
    expect(before.rows[0]?.idle_expires_at).toEqual(new Date("2026-09-20T00:30:00Z"));

    await expect(repository.revokeSubjectBySessionId(
      "61616161-6161-4616-8616-616161616161",
      new Date("2026-09-20T00:10:01Z"),
    )).resolves.toBe(2);
    const revoked = await pool.query(
      "SELECT count(*)::int AS count FROM account_sessions WHERE subject = $1 AND revoked_at IS NOT NULL",
      ["blocked-subject"],
    );
    expect(revoked.rows[0]?.count).toBe(2);
  });

  it("compare-and-swaps token ciphertext only for an active matching session", async () => {
    const repository = new PostgresSessionRepository(pool);
    const now = new Date("2026-09-20T00:20:00Z");
    await repository.insert({
      id: "99999999-9999-4999-8999-999999999999",
      subject: "token-refresh-user",
      keycloakSid: "token-refresh-sid",
      handleHash: Buffer.alloc(32, 26),
      tokenCiphertext: "encrypted-v1",
      createdAt: new Date("2026-09-20T00:00:00Z"),
      rotatedAt: new Date("2026-09-20T00:00:00Z"),
      lastSeenAt: now,
      idleExpiresAt: new Date("2026-09-20T00:30:00Z"),
      absoluteExpiresAt: new Date("2026-09-20T08:00:00Z"),
    });
    await expect(repository.getTokenCiphertext(
      "99999999-9999-4999-8999-999999999999",
      now,
    )).resolves.toBe("encrypted-v1");
    await expect(repository.replaceTokenCiphertext(
      "99999999-9999-4999-8999-999999999999",
      "stale",
      "encrypted-v2",
      undefined,
      now,
    )).resolves.toBe(false);
    await expect(repository.replaceTokenCiphertext(
      "99999999-9999-4999-8999-999999999999",
      "encrypted-v1",
      "encrypted-v2",
      undefined,
      now,
    )).resolves.toBe(true);
    await repository.revokeById("99999999-9999-4999-8999-999999999999", now);
    await expect(repository.getTokenCiphertext(
      "99999999-9999-4999-8999-999999999999",
      now,
    )).resolves.toBeNull();
  });

  it("atomically updates the token set and Keycloak sid for sid-only logout", async () => {
    const sessions = new PostgresSessionRepository(pool);
    const now = new Date("2026-09-20T00:20:00Z");
    const sessionId = "98989898-9898-4989-8989-989898989898";
    await sessions.insert({
      id: sessionId,
      subject: "sid-rotation-user",
      keycloakSid: "old-upstream-sid",
      handleHash: Buffer.alloc(32, 72),
      tokenCiphertext: "encrypted-v1",
      createdAt: new Date("2026-09-20T00:00:00Z"),
      rotatedAt: new Date("2026-09-20T00:00:00Z"),
      lastSeenAt: now,
      idleExpiresAt: new Date("2026-09-20T00:30:00Z"),
      absoluteExpiresAt: new Date("2026-09-20T08:00:00Z"),
    });

    await expect(sessions.replaceTokenCiphertext(
      sessionId,
      "encrypted-v1",
      "encrypted-v2",
      "new-upstream-sid",
      now,
    )).resolves.toBe(true);
    await expect(pool.query(
      "SELECT keycloak_sid, token_ciphertext FROM account_sessions WHERE id = $1",
      [sessionId],
    )).resolves.toMatchObject({
      rows: [{ keycloak_sid: "new-upstream-sid", token_ciphertext: "encrypted-v2" }],
    });

    const logout = new PostgresBackchannelLogoutRepository(pool);
    await expect(logout.consumeAndDeleteSessions({
      jtiHash: Buffer.alloc(32, 73),
      seenAt: now,
      replayExpiresAt: new Date("2026-09-20T00:30:00Z"),
      keycloakSid: "new-upstream-sid",
    })).resolves.toEqual({ accepted: true, deletedSessions: 1 });
  });

  it("hard-deletes only authentication material beyond the retention grace", async () => {
    await pool.query(
      `INSERT INTO account_oidc_transactions
        (id, state_hash, browser_binding_hash, payload_ciphertext, created_at, expires_at, consumed_at)
       VALUES
        ('22222222-2222-4222-8222-222222222222', $1, $2, 'old', now() - interval '3 hours', now() - interval '2 hours', now() - interval '2 hours'),
        ('33333333-3333-4333-8333-333333333333', $3, $4, 'recent', now(), now() + interval '5 minutes', NULL)`,
      [Buffer.alloc(32, 4), Buffer.alloc(32, 5), Buffer.alloc(32, 6), Buffer.alloc(32, 7)],
    );
    await pool.query(
      `INSERT INTO account_backchannel_logout_replays (jti_hash, seen_at, expires_at)
       VALUES ($1, now() - interval '2 hours', now() - interval '1 hour'),
              ($2, now(), now() + interval '10 minutes')`,
      [Buffer.alloc(32, 12), Buffer.alloc(32, 13)],
    );
    await pool.query(
      `INSERT INTO account_auth_rate_limits
        (key_hash, window_started_at, request_count, expires_at)
       VALUES ($1, now() - interval '2 minutes', 12, now() - interval '1 minute'),
              ($2, now(), 1, now() + interval '1 minute')`,
      [Buffer.alloc(32, 14), Buffer.alloc(32, 15)],
    );
    await pool.query(
      `INSERT INTO account_sessions
        (id, subject, handle_hash, token_ciphertext, created_at, rotated_at, last_seen_at,
         idle_expires_at, absolute_expires_at, revoked_at)
       VALUES
        ('44444444-4444-4444-8444-444444444444', 'revoked-old', $1, 'revoked-old-token',
         now() - interval '50 hours', now() - interval '50 hours', now() - interval '26 hours',
         now() + interval '1 hour', now() + interval '2 hours', now() - interval '25 hours'),
        ('55555555-5555-4555-8555-555555555555', 'expired-old', $2, 'expired-old-token',
         now() - interval '50 hours', now() - interval '50 hours', now() - interval '25 hours',
         now() - interval '25 hours', now() - interval '25 hours', NULL),
        ('66666666-6666-4666-8666-666666666666', 'expired-in-grace', $3, 'grace-token',
         now() - interval '31 hours', now() - interval '31 hours', now() - interval '23 hours',
         now() - interval '23 hours', now() - interval '23 hours', NULL),
        ('77777777-7777-4777-8777-777777777777', 'active', $4, 'active-token',
         now() - interval '1 hour', now() - interval '1 hour', now(),
         now() + interval '30 minutes', now() + interval '7 hours', NULL)`,
      [Buffer.alloc(32, 8), Buffer.alloc(32, 9), Buffer.alloc(32, 10), Buffer.alloc(32, 11)],
    );
    await pool.query(
      `INSERT INTO account_action_results
        (result_hash, session_id, action, outcome, created_at, expires_at, consumed_at)
       VALUES
        ($1, '77777777-7777-4777-8777-777777777777', 'otp', 'success', now() - interval '2 hours', now() - interval '1 hour', now() - interval '1 hour'),
        ($2, '77777777-7777-4777-8777-777777777777', 'passkey', 'cancelled', now(), now() + interval '5 minutes', NULL)`,
      [Buffer.alloc(32, 74), Buffer.alloc(32, 75)],
    );
    await pool.query(
      `INSERT INTO account_deletion_intents
        (id, subject_digest, session_id, proof_hash, local_receipt_hash, core_receipt_hash,
         recovery_kind, recovery_ciphertext, status, partial, requested_at, receipt_expires_at,
         fresh_until, created_at, updated_at)
       VALUES
        ('a1111111-1111-4111-8111-111111111111', $1, 'a1111111-1111-4111-8111-111111111112', $2, $3, NULL,
         'identity_tokens', 'stale-identity-tokens', 'awaiting_confirmation', false, NULL, NULL,
         now() - interval '1 minute', now() - interval '6 minutes', now() - interval '6 minutes'),
        ('a2222222-2222-4222-8222-222222222222', NULL, NULL, NULL, $4, $5,
         'core_receipt', 'accepted-core-receipt', 'processing', true, now() - interval '2 minutes', now() + interval '1 hour',
         now() - interval '1 minute', now() - interval '6 minutes', now() - interval '1 minute'),
        ('a3333333-3333-4333-8333-333333333333', NULL, NULL, NULL, $6, $7,
         'core_receipt', 'expired-core-receipt', 'processing', true, now() - interval '2 hours', now() - interval '1 minute',
         now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours'),
        ('a4444444-4444-4444-8444-444444444444', NULL, NULL, NULL, $8, $9,
         'core_receipt', 'active-core-receipt', 'processing', true, now() - interval '1 minute', now() + interval '1 hour',
         now() + interval '1 minute', now() - interval '1 minute', now())`,
      [
        Buffer.alloc(32, 76), Buffer.alloc(32, 77), Buffer.alloc(32, 78),
        Buffer.alloc(32, 79), Buffer.alloc(32, 80), Buffer.alloc(32, 81),
        Buffer.alloc(32, 82), Buffer.alloc(32, 83), Buffer.alloc(32, 84),
      ],
    );
    // A stale intent's typed confirmation goes with it.
    await pool.query(
      `INSERT INTO account_deletion_confirmations (intent_id, proof_hash, confirmed_at)
       VALUES ('a1111111-1111-4111-8111-111111111111', $1, now() - interval '5 minutes')`,
      [Buffer.alloc(32, 77)],
    );
    // A dismissed nudge is kept for twelve months, then asked again.
    await pool.query(
      `INSERT INTO account_notice_dismissals (subject_digest, notice, dismissed_at)
       VALUES ($1, 'add-personal', now() - interval '12 months' - interval '1 day'),
              ($1, 'make-personal-primary', now() - interval '11 months'),
              ($2, 'add-personal', now())`,
      [Buffer.alloc(32, 90), Buffer.alloc(32, 91)],
    );
    const maintenance = await readFile(resolve(process.cwd(), "maintenance/prune-auth.sql"), "utf8");
    const result = await pool.query(maintenance);
    expect(result.rows[0]?.deleted_notice_dismissals).toBe(1);
    await expect(pool.query("SELECT notice FROM account_notice_dismissals ORDER BY subject_digest, notice"))
      .resolves.toMatchObject({ rows: [{ notice: "make-personal-primary" }, { notice: "add-personal" }] });
    expect(result.rows[0]?.deleted_transactions).toBe(1);
    expect(result.rows[0]?.deleted_sessions).toBe(2);
    expect(result.rows[0]?.deleted_logout_replays).toBe(1);
    expect(result.rows[0]?.deleted_rate_limits).toBe(1);
    expect(result.rows[0]?.deleted_action_results).toBe(1);
    expect(result.rows[0]?.deleted_deletion_intents).toBe(2);
    expect(result.rows[0]?.scrubbed_deletion_recovery).toBe(1);
    const remainingTransactions = await pool.query(
      "SELECT payload_ciphertext FROM account_oidc_transactions",
    );
    expect(remainingTransactions.rows).toEqual([{ payload_ciphertext: "recent" }]);
    const remainingSessions = await pool.query(
      "SELECT token_ciphertext FROM account_sessions ORDER BY token_ciphertext",
    );
    expect(remainingSessions.rows).toEqual([
      { token_ciphertext: "active-token" },
      { token_ciphertext: "grace-token" },
    ]);
    const remainingActionResults = await pool.query(
      "SELECT action, outcome FROM account_action_results",
    );
    expect(remainingActionResults.rows).toEqual([{ action: "passkey", outcome: "cancelled" }]);
    await expect(pool.query("SELECT count(*)::integer AS count FROM account_deletion_confirmations"))
      .resolves.toMatchObject({ rows: [{ count: 0 }] });
    const remainingDeletionIntents = await pool.query(
      `SELECT id, local_receipt_hash, recovery_kind, recovery_ciphertext
         FROM account_deletion_intents
        ORDER BY id`,
    );
    expect(remainingDeletionIntents.rows).toEqual([
      {
        id: "a2222222-2222-4222-8222-222222222222",
        local_receipt_hash: null,
        recovery_kind: null,
        recovery_ciphertext: null,
      },
      {
        id: "a4444444-4444-4444-8444-444444444444",
        local_receipt_hash: Buffer.alloc(32, 83),
        recovery_kind: "core_receipt",
        recovery_ciphertext: "active-core-receipt",
      },
    ]);
  });

  it("atomically consumes logout jti and hard-deletes matching sid sessions", async () => {
    await pool.query(
      `INSERT INTO account_sessions
        (id, subject, keycloak_sid, handle_hash, token_ciphertext, created_at, rotated_at,
         last_seen_at, idle_expires_at, absolute_expires_at)
       VALUES
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'user-one', 'sid-one', $1, 'secret-token',
         now(), now(), now(), now() + interval '30 minutes', now() + interval '8 hours'),
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'user-one', 'sid-two', $2, 'other-token',
         now(), now(), now(), now() + interval '30 minutes', now() + interval '8 hours')`,
      [Buffer.alloc(32, 16), Buffer.alloc(32, 17)],
    );
    const repository = new PostgresBackchannelLogoutRepository(pool);
    const input = {
      jtiHash: Buffer.alloc(32, 18),
      seenAt: new Date(),
      replayExpiresAt: new Date(Date.now() + 10 * 60 * 1_000),
      keycloakSid: "sid-one",
      subject: "user-one",
    };
    const results = await Promise.all([
      repository.consumeAndDeleteSessions(input),
      repository.consumeAndDeleteSessions(input),
    ]);

    expect(results.filter((result) => result.accepted)).toHaveLength(1);
    expect(results.reduce((sum, result) => sum + result.deletedSessions, 0)).toBe(1);
    const remaining = await pool.query("SELECT keycloak_sid, token_ciphertext FROM account_sessions");
    expect(remaining.rows).toEqual([{ keycloak_sid: "sid-two", token_ciphertext: "other-token" }]);
  });

  it("enforces a fixed-window limit atomically", async () => {
    const repository = new PostgresRateLimitRepository(pool);
    const input = {
      keyHash: Buffer.alloc(32, 19),
      windowStartedAt: new Date("2026-09-20T00:00:00Z"),
      windowExpiresAt: new Date("2026-09-20T00:01:00Z"),
      limit: 10,
    };
    const decisions = await Promise.all(
      Array.from({ length: 30 }, () => repository.consume(input)),
    );
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(10);
    expect(Math.max(...decisions.map((decision) => decision.count))).toBe(30);
  });
});

databaseDescribe("PostgreSQL schema after every migration", () => {
  const schema = "account_center_all_migrations_test";
  const nativeTables = [
    "account_native_bridge_request_nonces",
    "account_native_bridges",
    "account_native_handoffs",
  ];
  const admin = new Pool({ connectionString: databaseUrl, max: 1 });
  const pool = new Pool({ connectionString: databaseUrl, max: 1, options: `-c search_path=${schema}` });

  async function applyMigration(migrationName: string) {
    await pool.query(await readFile(resolve(process.cwd(), "migrations", migrationName), "utf8"));
  }

  async function nativeTablesPresent() {
    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name = ANY($1::text[])
        ORDER BY table_name`,
      [nativeTables],
    );
    return result.rows.map((row) => row.table_name);
  }

  beforeAll(async () => {
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`CREATE SCHEMA ${schema}`);
  });

  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  });

  it("drops the retired native handoff tables, rows and all, and prune-auth still runs", async () => {
    const dropMigration = "0008_drop_native_handoff.sql";
    const migrationNames = (await readdir(resolve(process.cwd(), "migrations")))
      .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
      .sort();
    expect(migrationNames).toContain(dropMigration);
    for (const name of migrationNames.filter((name) => name < dropMigration)) await applyMigration(name);
    expect(await nativeTablesPresent()).toEqual(nativeTables);
    // Production may still hold a few leftover rows when the drop is run.
    await pool.query(
      `INSERT INTO account_native_handoffs
        (id, code_hash, subject, keycloak_sid, authenticated_at, created_at, expires_at)
       VALUES ('12121212-1212-4212-8212-121212121212', $1, 'native', 'sid', now(), now(), now() + interval '45 seconds')`,
      [Buffer.alloc(32, 50)],
    );
    await pool.query(
      `INSERT INTO account_native_bridges
        (id, code_hash, subject, keycloak_sid, authenticated_at, created_at, expires_at)
       VALUES ('14141414-1414-4414-8414-141414141414', $1, 'native', 'sid', now(), now(), now() + interval '45 seconds')`,
      [Buffer.alloc(32, 52)],
    );
    await pool.query(
      `INSERT INTO account_native_bridge_request_nonces (nonce_hash, seen_at, expires_at)
       VALUES ($1, now(), now() + interval '1 minute')`,
      [Buffer.alloc(32, 54)],
    );

    for (const name of migrationNames.filter((name) => name >= dropMigration)) await applyMigration(name);
    expect(await nativeTablesPresent()).toEqual([]);
    await applyMigration(dropMigration);
    expect(await nativeTablesPresent()).toEqual([]);

    const maintenance = await readFile(resolve(process.cwd(), "maintenance/prune-auth.sql"), "utf8");
    const result = await pool.query(maintenance);
    expect(result.rows).toEqual([{
      deleted_transactions: 0,
      deleted_sessions: 0,
      deleted_logout_replays: 0,
      deleted_rate_limits: 0,
      deleted_action_results: 0,
      deleted_deletion_intents: 0,
      deleted_notice_dismissals: 0,
      scrubbed_deletion_recovery: 0,
      scrubbed_sudo_proofs: 0,
    }]);
  });
});

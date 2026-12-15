import "server-only";

import Redis from "ioredis";
import type { AccountAccessGateConfig } from "@/server/access-gate/config";
import {
  ACCOUNT_ACCESS_CONTRACT_KEY,
  ACCOUNT_ACCESS_CONTRACT_VALUE,
  ACCOUNT_ACCESS_ISSUER,
  ACCOUNT_ACCESS_MARKER_VALUE,
  accountAccessMarkerKey,
} from "@/server/access-gate/contract";

export type AccountAccessDecision = "active" | "blocked" | "unavailable";

export interface AccountAccessGate {
  decide(subject: string): Promise<AccountAccessDecision>;
  ready(): Promise<boolean>;
}

type RedisReads = {
  mget(...keys: string[]): Promise<Array<string | null>>;
  get(key: string): Promise<string | null>;
};

export class RedisAccountAccessGate implements AccountAccessGate {
  constructor(
    private readonly redis: RedisReads,
    private readonly issuer: string = ACCOUNT_ACCESS_ISSUER,
  ) {}

  async decide(subject: string): Promise<AccountAccessDecision> {
    try {
      const [contract, marker] = await this.redis.mget(
        ACCOUNT_ACCESS_CONTRACT_KEY,
        accountAccessMarkerKey(this.issuer, subject),
      );
      if (contract !== ACCOUNT_ACCESS_CONTRACT_VALUE) return "unavailable";
      if (marker === null) return "active";
      return marker === ACCOUNT_ACCESS_MARKER_VALUE ? "blocked" : "unavailable";
    } catch {
      return "unavailable";
    }
  }

  async ready() {
    try {
      return await this.redis.get(ACCOUNT_ACCESS_CONTRACT_KEY) === ACCOUNT_ACCESS_CONTRACT_VALUE;
    } catch {
      return false;
    }
  }
}

class DisabledAccountAccessGate implements AccountAccessGate {
  async decide(): Promise<AccountAccessDecision> {
    return "active";
  }

  async ready() {
    return true;
  }
}

/** The deadline is counted in this many timers, one after the other; see `BoundedRedisReads.deadline`. */
const DEADLINE_SLICES = 4;

class BoundedRedisReads implements RedisReads {
  private connection?: Promise<void>;

  constructor(
    private redis: Redis,
    private readonly timeoutMs: number,
  ) {}

  private connect(redis: Redis) {
    redis.on("error", () => {
      // Decisions are returned as unavailable. Never log connection material here.
    });
    redis.once("end", () => this.discard(redis));
    return redis.connect();
  }

  private discard(redis: Redis) {
    // A timeout can leave ioredis waiting for AUTH or CLIENT even after TCP connected.
    // Disconnect is asynchronous. Give the next request its own lazy client so neither
    // the old socket's end event nor a concurrent timeout can reset the new connection.
    if (this.redis !== redis) return;
    this.redis = redis.duplicate();
    this.connection = undefined;
    if (redis.status !== "end") redis.disconnect();
  }

  /**
   * Rejects when Redis has not answered within the deadline. Time this process spends blocked (a
   * long render, a garbage collection) is not Redis's: after it, Node runs the timers that are due
   * before it reads a reply that has already arrived, so one timer for the whole deadline would
   * turn a healthy Redis into "unavailable" and the person's page into a 503. Counted in slices, a
   * block uses up one of them at most and the reply is read during the rest. A Redis that does not
   * answer is still given up on after the configured time.
   */
  private async deadline<T>(read: (redis: Redis) => Promise<T>) {
    const redis = this.redis;
    const connected = this.connection ??= this.connect(redis);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        connected.then(() => read(redis)),
        new Promise<never>((_, reject) => {
          let slices = DEADLINE_SLICES;
          const slice = () => {
            if (slices === 0) {
              this.discard(redis);
              reject(new Error("Account access Redis deadline exceeded."));
              return;
            }
            slices -= 1;
            timer = setTimeout(slice, this.timeoutMs / DEADLINE_SLICES);
          };
          slice();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  mget(...keys: string[]) {
    return this.deadline((redis) => redis.mget(...keys));
  }

  get(key: string) {
    return this.deadline((redis) => redis.get(key));
  }
}

export function createAccountAccessGate(config: AccountAccessGateConfig): AccountAccessGate {
  if (config.mode === "off") return new DisabledAccountAccessGate();
  const redis = new Redis({
    host: config.host,
    port: config.port,
    username: config.username,
    password: config.password,
    db: config.database,
    lazyConnect: true,
    // The reader ACL has no INFO, which ioredis' ready check sends; ready()
    // proves the connection by reading the contract key instead.
    enableReadyCheck: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
    // No commandTimeout: it is a single timer too. BoundedRedisReads bounds every read.
    connectTimeout: config.operationTimeoutMs,
    ...(config.tls
      ? {
          tls: {
            servername: config.tlsServerName,
            ...(config.tlsCa ? { ca: config.tlsCa } : {}),
            ...(config.tlsCert ? { cert: config.tlsCert } : {}),
            ...(config.tlsKey ? { key: config.tlsKey } : {}),
          },
        }
      : {}),
  });
  return new RedisAccountAccessGate(
    new BoundedRedisReads(redis, config.operationTimeoutMs),
  );
}

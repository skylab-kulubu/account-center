// @vitest-environment node

import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { ACCOUNT_ACCESS_CONTRACT_VALUE } from "@/server/access-gate/contract";
import { createAccountAccessGate } from "@/server/access-gate/gate";

const DEADLINE_MS = 200;

/**
 * A Redis in a thread of its own, so it answers while this thread is blocked. It speaks just
 * enough of the protocol for the gate; with `silent`, it connects but never answers a read.
 */
const redisThread = `
  const net = require("node:net");
  const { parentPort, workerData } = require("node:worker_threads");
  const bulk = (value) => "$" + Buffer.byteLength(value) + "\\r\\n" + value + "\\r\\n";
  const server = net.createServer((socket) => socket.on("data", (chunk) => {
    for (const [, name] of chunk.toString().matchAll(/\\*\\d+\\r\\n\\$\\d+\\r\\n([a-z]+)\\r\\n/gi)) {
      const command = name.toLowerCase();
      if (command !== "mget" && command !== "get") socket.write("+OK\\r\\n");
      else if (!workerData.silent) socket.write(command === "get" ? bulk(workerData.contract) : "*2\\r\\n" + bulk(workerData.contract) + "$-1\\r\\n");
    }
  }));
  server.listen(0, "127.0.0.1", () => parentPort.postMessage(server.address().port));
`;

let thread: Worker | undefined;

async function gateOn(options: { silent: boolean }) {
  thread = new Worker(redisThread, { eval: true, workerData: { ...options, contract: ACCOUNT_ACCESS_CONTRACT_VALUE } });
  const port = await new Promise<number>((resolve, reject) => {
    thread!.once("message", resolve);
    thread!.once("error", reject);
  });
  return createAccountAccessGate({
    mode: "enforce",
    host: "127.0.0.1",
    port,
    username: "account-center",
    password: "not-used",
    database: 15,
    tls: false,
    operationTimeoutMs: DEADLINE_MS,
  });
}

/** Holds this thread, as a long render or a garbage collection does: no timer fires, no reply is read. */
function blockEventLoop(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

describe("the gate's deadline", () => {
  afterEach(async () => {
    await thread?.terminate();
    thread = undefined;
  });

  it.each([
    { when: "before the question leaves", turns: 0 },
    { when: "while the answer is on its way", turns: 20 },
  ])("is not used up by a blocked event loop ($when)", async ({ turns }) => {
    const gate = await gateOn({ silent: false });
    await expect(gate.ready()).resolves.toBe(true);

    const decision = gate.decide("subject");
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
    blockEventLoop(2 * DEADLINE_MS);
    await expect(decision).resolves.toBe("active");
  });

  it("still closes on a Redis that does not answer, in about the configured time", async () => {
    const gate = await gateOn({ silent: true });
    const started = performance.now();
    await expect(gate.decide("subject")).resolves.toBe("unavailable");
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(DEADLINE_MS - 20);
    expect(elapsed).toBeLessThan(5 * DEADLINE_MS);
  });
});

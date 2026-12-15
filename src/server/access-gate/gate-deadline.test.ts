// @vitest-environment node

import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { ACCOUNT_ACCESS_CONTRACT_VALUE } from "@/server/access-gate/contract";
import { createAccountAccessGate } from "@/server/access-gate/gate";

const DEADLINE_MS = 200;

/**
 * A Redis in a thread of its own, so it answers while this thread is blocked. It speaks just
 * enough of the protocol for the gate. Only the first connection can stall.
 */
const redisThread = `
  const net = require("node:net");
  const { parentPort, workerData } = require("node:worker_threads");
  const bulk = (value) => "$" + Buffer.byteLength(value) + "\\r\\n" + value + "\\r\\n";
  let connections = 0;
  parentPort.on("message", () => parentPort.postMessage(connections));
  const server = net.createServer((socket) => {
    const stall = ++connections === 1 && workerData.stall;
    if (stall) socket.once("end", () => parentPort.postMessage("released"));
    socket.on("data", (chunk) => {
      if (stall === "handshake") return;
      for (const [, name] of chunk.toString().matchAll(/\\*\\d+\\r\\n\\$\\d+\\r\\n([a-z]+)\\r\\n/gi)) {
        const command = name.toLowerCase();
        if (command !== "mget" && command !== "get") socket.write("+OK\\r\\n");
        else if (!stall) socket.write(command === "get" ? bulk(workerData.contract) : "*2\\r\\n" + bulk(workerData.contract) + "$-1\\r\\n");
      }
    });
  });
  server.listen(0, "127.0.0.1", () => parentPort.postMessage(server.address().port));
`;

let thread: Worker | undefined;

async function gateOn(stall?: "handshake" | "read") {
  thread = new Worker(redisThread, { eval: true, workerData: { stall, contract: ACCOUNT_ACCESS_CONTRACT_VALUE } });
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
    const gate = await gateOn();
    await expect(gate.ready()).resolves.toBe(true);

    const decision = gate.decide("subject");
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
    blockEventLoop(2 * DEADLINE_MS);
    await expect(decision).resolves.toBe("active");
  });

  it.each(["handshake", "read"] as const)("fails closed on a stalled %s and recovers on the next request", async (stall) => {
    const gate = await gateOn(stall);
    const released = once(thread!, "message");
    const started = performance.now();
    const decision = gate.decide("subject");
    const concurrent = gate.ready();
    await expect(decision).resolves.toBe("unavailable");
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(DEADLINE_MS - 20);
    expect(elapsed).toBeLessThan(5 * DEADLINE_MS);

    // Immediately start a new connection. The other timeout and the old socket's close
    // must not interrupt it or cause the next decision to open a third connection.
    await expect(gate.ready()).resolves.toBe(true);
    await expect(concurrent).resolves.toBe(false);
    await expect(released).resolves.toEqual(["released"]);
    await expect(gate.decide("subject")).resolves.toBe("active");
    thread!.postMessage("connections");
    await expect(once(thread!, "message")).resolves.toEqual([2]);
  });
});

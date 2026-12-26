import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startAccessRedisTls } from "./e2e-access-redis-tls.mjs";
import { ensureE2eCertificate } from "./e2e-certificate.mjs";
import { startMockCore } from "./e2e-mock-core.mjs";

const { keyFile, certificateFile } = ensureE2eCertificate();

/** The default browser-test server; `start-e2e-erasure-server.mjs` runs a second one beside it. */
const port = process.env.E2E_PORT ?? "3100";

/**
 * `E2E_SERVER=build` serves the finished `pnpm build` instead of `next dev`, as
 * CI does: nothing is compiled while the tests run, and they see the
 * application production ships.
 */
const built = process.env.E2E_SERVER === "build";

/** Keeps every compiled route for the whole run; see `onDemandEntries` in `next.config.ts`. */
process.env.E2E_KEEP_ROUTES_COMPILED = "1";

/**
 * Unless the environment points at a core of its own, the browser tests run
 * against the loopback mock core on the same self-signed certificate as the
 * app. `--experimental-https-ca` makes the dev server worker trust that
 * certificate for its outbound core calls (Next sets NODE_EXTRA_CA_CERTS for
 * the worker from it; the built server gets the variable itself), and the mock's picture URLs point at the app origin
 * so the page's Content Security Policy stays exactly what production ships.
 */
const mockCore = process.env.CORE_API_URL
  ? null
  : await startMockCore({
      port: Number(process.env.E2E_MOCK_CORE_PORT ?? "3101"),
      keyFile,
      certificateFile,
      pictureBase: process.env.APP_URL ?? `https://127.0.0.1:${port}`,
    });

/**
 * With the mock core in place, `e2e-realm-redirect.mjs` sends the realm's
 * sky-account calls for `e2e-realm-` subjects to it as well.
 */
const realmRedirect = new URL("./e2e-realm-redirect.mjs", import.meta.url).href;
const env = mockCore
  ? {
      ...process.env,
      CORE_API_URL: mockCore.origin,
      // The mock serves SkyNotify's person endpoints under /skynotify, as production's API path does.
      SKYNOTIFY_API_URL: `${mockCore.origin}/skynotify`,
      E2E_MOCK_REALM_ORIGIN: mockCore.origin,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${realmRedirect}`].filter(Boolean).join(" "),
    }
  : process.env;

async function startBuiltServer() {
  const redis = env.ACCOUNT_ACCESS_GATE_MODE === "enforce" ? await startAccessRedisTls({ keyFile, certificateFile }) : {};
  const server = fileURLToPath(new URL("./e2e-built-server.mjs", import.meta.url));
  return spawn(process.execPath, [server, port, keyFile, certificateFile], {
    env: { ...env, ...redis, NODE_ENV: "production", NODE_EXTRA_CA_CERTS: certificateFile },
    stdio: "inherit",
  });
}

function startDevelopmentServer() {
  const nextBinary = join(process.cwd(), "node_modules", ".bin", "next");
  return spawn(
    nextBinary,
    [
      "dev",
      "--webpack",
      "--port",
      port,
      "--experimental-https",
      "--experimental-https-key",
      keyFile,
      "--experimental-https-cert",
      certificateFile,
      "--experimental-https-ca",
      certificateFile,
    ],
    { env, stdio: "inherit" },
  );
}

const child = built ? await startBuiltServer() : startDevelopmentServer();

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  void mockCore?.close().finally(() => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 1);
  });
});

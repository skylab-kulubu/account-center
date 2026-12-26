/**
 * Serves the built application (`pnpm build`) over HTTPS for the browser tests.
 * `next start` has no HTTPS option, and the session cookie (`__Host-`) needs it.
 * Only `start-e2e-server.mjs` runs this, with `E2E_SERVER=build`.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import next from "next";

const [port, keyFile, certificateFile] = process.argv.slice(2);
const hostname = "127.0.0.1";

const app = next({ dev: false, hostname, port: Number(port) });
await app.prepare();
createServer(
  { key: readFileSync(keyFile), cert: readFileSync(certificateFile) },
  app.getRequestHandler(),
).listen(Number(port), hostname);

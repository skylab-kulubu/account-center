import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { createServer } from "node:tls";

/**
 * In production the access gate talks to Redis only over TLS with a client
 * certificate, so the built application needs that too. This puts such a port
 * in front of the browser tests' plain Redis, with the tests' own certificate
 * as authority, server and client, and returns the application's settings for it.
 */
export async function startAccessRedisTls({ keyFile, certificateFile }) {
  const certificate = readFileSync(certificateFile);
  const server = createServer(
    { key: readFileSync(keyFile), cert: certificate, ca: certificate, requestCert: true, rejectUnauthorized: true },
    (client) => {
      const redis = connect(Number(process.env.ACCOUNT_ACCESS_REDIS_PORT), process.env.ACCOUNT_ACCESS_REDIS_HOST);
      // Either end closing or failing takes the other with it
      client.on("error", () => redis.destroy()).on("close", () => redis.destroy());
      redis.on("error", () => client.destroy()).on("close", () => client.destroy());
      client.pipe(redis).pipe(client);
    },
  );
  await new Promise((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  return {
    ACCOUNT_ACCESS_REDIS_HOST: "127.0.0.1",
    ACCOUNT_ACCESS_REDIS_PORT: String(server.address().port),
    ACCOUNT_ACCESS_REDIS_TLS: "true",
    ACCOUNT_ACCESS_REDIS_TLS_SERVER_NAME: "localhost",
    ACCOUNT_ACCESS_REDIS_CA_CERT_FILE: certificateFile,
    ACCOUNT_ACCESS_REDIS_TLS_CERT_FILE: certificateFile,
    ACCOUNT_ACCESS_REDIS_TLS_KEY_FILE: keyFile,
  };
}

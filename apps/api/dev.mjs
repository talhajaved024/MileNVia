import { gmailAccountLinkSender } from "./invite-mail.mjs";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { database } from "./database.ts";
import { seed } from "./accounts.mjs";
import { token } from "./security.ts";
import { build } from "./server.mjs";
if (process.env.NODE_ENV === "production") throw Error("Development only");
process.umask(0o077);
const dir = resolve(process.env.PM_DEV_DIR ?? ".local/dev");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = resolve(dir, "development.sqlite");
const credentialsFile = resolve(
  process.env.PM_E2E_CREDENTIALS ?? resolve(dir, "credentials.json"),
);
const fresh = !existsSync(file),
  seedOnly = process.argv.includes("--seed-only");
if (seedOnly && !fresh)
  throw Error("Choose a new PM_DEV_DIR for a disposable seed");
if (fresh && existsSync(credentialsFile))
  throw Error("Credential destination already exists");
const db = database(file, true);
try {
  if (fresh) {
    const accounts = await seed(db);
    const credentials = Object.fromEntries(
      Object.entries(accounts).map(([role, { email, password }]) => [
        role,
        { email, password },
      ]),
    );
    writeFileSync(credentialsFile, JSON.stringify(credentials, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Development credentials saved to", credentialsFile);
  }
} finally {
  db.close();
}
if (!seedOnly) {
  const secretFile = resolve(dir, "session-secret");
  if (!existsSync(secretFile))
    writeFileSync(secretFile, token(), { flag: "wx", mode: 0o600 });
  const awaitingPassword =
    process.env.GMAIL_USER && !process.env.GMAIL_APP_PASSWORD;
  if (awaitingPassword)
    console.warn(
      "Development invites use manual links until GMAIL_APP_PASSWORD is set.",
    );
  const app = await build({
    file,
    secret: readFileSync(secretFile, "utf8"),
    sendAccountLink: awaitingPassword
      ? null
      : gmailAccountLinkSender(process.env),
    origin: process.env.ORIGIN ?? "http://localhost:5173",
  });
  const address = await app.listen({
    port: Number(process.env.PORT ?? 3001),
    host: "127.0.0.1",
  });
  console.log("API listening at", address + "/api/v1");
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => app.close());
}

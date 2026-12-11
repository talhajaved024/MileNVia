// Exercise the same images, volumes and proxy configuration used for production.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { request } from "node:https";
import { setTimeout as wait } from "node:timers/promises";
const project = "pm-check-" + randomUUID(),
  port = Number(process.env.SMOKE_PORT ?? 9443);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Invalid SMOKE_PORT");
const origin = "https://localhost:" + port;
const env = {
  ...process.env,
  DOMAIN: "localhost",
  SMOKE_PORT: String(port),
  SESSION_SECRET: randomBytes(32).toString("base64url"),
};
function compose(args, options = {}) {
  return execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      "compose.yaml",
      "-f",
      "infra/compose-smoke.yaml",
      ...args,
    ],
    { env, encoding: "utf8", ...options },
  );
}
let ca;
function http(path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        servername: "localhost",
        port,
        path,
        ca,
        method: body === undefined ? "GET" : "POST",
        headers: { host: "localhost:" + port, ...headers },
        timeout: 5000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(Error("HTTPS timeout")));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
async function ready() {
  const end = Date.now() + 45000;
  while (Date.now() < end) {
    try {
      const response = await http("/api/v1/health/ready");
      if (response.status === 200 && JSON.parse(response.body).ok) return;
    } catch {}
    await wait(500);
  }
  throw Error("Caddy HTTPS readiness failed");
}
compose(["config", "--quiet"]);
compose(["build", "api", "edge"], { stdio: "inherit" });
try {
  const password = randomBytes(32).toString("base64url"),
    email = "ceo@dev.invalid";
  const operator = ["node", "apps/api/operator.mjs"];
  compose(["run", "--rm", "-T", "api", ...operator, "init"]);
  compose(
    [
      "run",
      "--rm",
      "-T",
      "-e",
      "BOOTSTRAP_PASSWORD_FILE=/tmp/initial",
      "api",
      "sh",
      "-c",
      'umask 077 && cat > "$BOOTSTRAP_PASSWORD_FILE" && exec node apps/api/operator.mjs bootstrap ceo@dev.invalid',
    ],
    { input: password },
  );
  const enrollment = compose([
    "run",
    "--rm",
    "-T",
    "api",
    ...operator,
    "enroll-mfa",
    email,
  ]);
  const recovery = enrollment
    .trim()
    .split("Single-use recovery codes")[1]
    .trim()
    .split(/\s+/)[0];
  compose(["up", "-d", "--wait", "--wait-timeout", "90"]);
  for (let i = 0; i < 30; i++) {
    try {
      ca = compose(
        [
          "exec",
          "-T",
          "edge",
          "cat",
          "/data/caddy/pki/authorities/local/root.crt",
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      break;
    } catch {
      await wait(500);
    }
  }
  assert.ok(ca, "Caddy local CA required");
  await ready();
  const page = await http("/projects");
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(
    page.headers["content-security-policy"],
    /frame-ancestors 'none'/,
  );
  assert.match(page.headers["strict-transport-security"], /max-age=/);
  const asset = page.body.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(asset);
  assert.equal((await http(asset)).status, 200);
  const pre = await http("/api/v1/auth/csrf"),
    common = { origin, "content-type": "application/json" };
  const login = await http(
    "/api/v1/auth/login",
    {
      ...common,
      cookie: pre.headers["set-cookie"][0].split(";")[0],
      "x-csrf-token": JSON.parse(pre.body).csrfToken,
    },
    { email, password, otp: recovery },
  );
  assert.equal(login.status, 200);
  const session = login.headers["set-cookie"].find((h) =>
    h.startsWith("__Host-pm_session="),
  );
  assert.match(session, /; Secure/i);
  const headers = {
    ...common,
    cookie: session.split(";")[0],
    "x-csrf-token": JSON.parse(login.body).csrfToken,
  };
  const res = await http("/api/v1/projects", headers, {
    key: "CI",
    name: "Compose restart check",
  });
  assert.equal(res.status, 200);
  const id = JSON.parse(res.body).id;
  compose(["restart", "api"]);
  await ready();
  const saved = await http("/api/v1/projects/" + id, headers);
  assert.equal(saved.status, 200);
  assert.equal(JSON.parse(saved.body).id, id);
  compose(["exec", "-T", "api", ...operator, "verify"]);
  console.log(
    "Production images served web assets and authenticated API requests over trusted local TLS. Project and session survived API restart.",
  );
} finally {
  // The random Compose project owns only this rehearsal's ephemeral containers, images and volumes.
  compose(["down", "--volumes", "--remove-orphans", "--rmi", "local"], {
    stdio: "inherit",
  });
}

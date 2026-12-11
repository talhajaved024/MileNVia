import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { mkdtemp, writeFile, rm, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { totp } from "../mfa.ts";
import { token } from "../security.ts";
const operator = fileURLToPath(new URL("../operator.mjs", import.meta.url));
const server = fileURLToPath(new URL("../server.mjs", import.meta.url));
const exec = promisify(execFile);

test(
  "production CLI bootstrap, MFA, restart, session revocation and isolated operator restore",
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pm-production-"));
    const origin = "https://pm.example.invalid",
      email = "bootstrap@dev.invalid",
      password = token();
    const env = {
      ...process.env,
      NODE_ENV: "production",
      ORIGIN: origin,
      SESSION_SECRET: token(),
      DB_FILE: join(dir, "live", "pm.sqlite"),
      BOOTSTRAP_PASSWORD_FILE: join(dir, "initial-password"),
      PORT: "0",
      HOST: "127.0.0.1",
      UPLOADS_DIR: join(dir, "uploads"),
      RESULTS_DIR: join(dir, "results"),
      BACKUPS_DIR: join(dir, "backups"),
    };
    const cli = (...args) =>
      exec(process.execPath, [operator, ...args], { env });
    let child, base;
    async function stop() {
      if (child && child.exitCode === null && child.signalCode === null) {
        const done = once(child, "exit");
        child.kill();
        await done;
      }
    }
    t.after(async () => {
      await stop();
      await rm(dir, { recursive: true, force: true });
    });
    async function start() {
      child = spawn(process.execPath, [server], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      for await (const line of createInterface({ input: child.stdout })) {
        const msg = JSON.parse(line).msg ?? "";
        if (msg.startsWith("Server listening at ")) {
          base = msg.slice("Server listening at ".length) + "/api/v1";
          return;
        }
      }
      assert.fail("Production service exited before listening");
    }
    async function login(otp, status) {
      const pre = await fetch(base + "/auth/csrf");
      const cookie = pre.headers.getSetCookie()[0];
      assert.match(cookie, /; Secure/i);
      assert.match(cookie, /; HttpOnly/i);
      assert.match(cookie, /SameSite=Strict/i);
      assert.doesNotMatch(cookie, /;\s*Domain=/i);
      const res = await fetch(base + "/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          cookie: cookie.split(";")[0],
          "x-csrf-token": (await pre.json()).csrfToken,
        },
        body: JSON.stringify({ email, password, otp }),
      });
      assert.equal(res.status, status);
      if (status !== 200) {
        await res.arrayBuffer();
        return;
      }
      const session = res.headers
        .getSetCookie()
        .find((x) => x.startsWith("__Host-pm_session="));
      assert.match(session, /; Secure/i);
      return {
        cookie: session.split(";")[0],
        "x-csrf-token": (await res.json()).csrfToken,
        origin,
      };
    }
    await writeFile(env.BOOTSTRAP_PASSWORD_FILE, password, { mode: 0o600 });
    await cli("init");
    await cli("bootstrap", email);
    await assert.rejects(cli("bootstrap", email));
    await start();
    await login(undefined, 401);
    const enrolled = await cli("enroll-mfa", email);
    const codes = enrolled.stdout
      .trim()
      .split("Single-use recovery codes")[1]
      .trim()
      .split(/\s+/);
    assert.equal(codes.length, 8);
    // A lost authenticator: enroll-mfa again replaces the factor and its recovery codes. reset-mfa refuses the CEO,
    // who cannot sign in without a factor in production.
    await assert.rejects(cli("reset-mfa", email), /use enroll-mfa/);
    const replaced = await cli("enroll-mfa", email);
    const newCodes = replaced.stdout
      .trim()
      .split("Single-use recovery codes")[1]
      .trim()
      .split(/\s+/);
    assert.notEqual(newCodes[0], codes[0]);
    await login(codes[1], 401);
    codes.splice(0, codes.length, ...newCodes);
    const headers = await login(codes[0], 200);
    const created = await fetch(base + "/projects", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ key: "OPS", name: "Operator rehearsal" }),
    });
    assert.equal(created.status, 200);
    const project = (await created.json()).id;
    await stop();
    await start();
    const persisted = await fetch(base + "/projects/" + project, { headers });
    assert.equal(persisted.status, 200);
    assert.equal((await persisted.json()).name, "Operator rehearsal");
    await cli("revoke-sessions");
    assert.equal((await fetch(base + "/auth/me", { headers })).status, 401);
    const snapshot = join(dir, "snapshot"),
      destination = join(dir, "recovered");
    const offlineBackup = join(dir, "offline-upgrade");
    await assert.rejects(
      cli("upgrade", offlineBackup),
      /holds this database installation/,
    );
    await assert.rejects(access(offlineBackup), { code: "ENOENT" });
    await cli("backup", snapshot);
    await cli("restore", snapshot, destination);
    await stop();
    env.DB_FILE = join(destination, "restored.sqlite");
    env.UPLOADS_DIR = join(destination, "uploads");
    await cli("upgrade", offlineBackup);
    await access(join(offlineBackup, "sha256"));
    await cli("verify");
    await start();
    await login(codes[0], 401);
    const recoveredHeaders = await login(codes[1], 200);
    const restored = await fetch(base + "/projects/" + project, {
      headers: recoveredHeaders,
    });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).id, project);
    const replacement = token(),
      old = env.SESSION_SECRET;
    env.NEW_SESSION_SECRET_FILE = join(dir, "next-secret");
    await writeFile(env.NEW_SESSION_SECRET_FILE, replacement, { mode: 0o600 });
    await assert.rejects(cli("rotate-secret")); // Live API holds the installation lease.
    await stop();
    env.SESSION_SECRET = token();
    await assert.rejects(cli("rotate-secret"));
    env.SESSION_SECRET = old;
    await cli("rotate-secret");
    env.SESSION_SECRET = replacement;
    await start();
    assert.equal(
      (await fetch(base + "/auth/me", { headers: recoveredHeaders })).status,
      401,
    );
    const enrollmentKey = replaced.stdout.match(/\) ([A-Z2-7]{32})/)[1];
    const bits = Array.from(enrollmentKey, (c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    ).join("");
    const numericCode = totp(
      Buffer.from(bits.match(/.{8}/g).map((s) => parseInt(s, 2))),
      Math.floor(Date.now() / 30000),
    );
    const latest = await login(numericCode, 200);
    await login(numericCode, 401);
    assert.equal(
      (await fetch(base + "/auth/me", { headers: latest })).status,
      200,
    );
  },
);

import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
const cli = fileURLToPath(new URL("../dev.mjs", import.meta.url));
test(
  "disposable seed and configurable preview origin work through the real development CLI",
  { timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pm-preview-")),
      origin = "http://localhost:4173";
    const env = {
      ...process.env,
      NODE_ENV: "development",
      PORT: "0",
      ORIGIN: origin,
      PM_DEV_DIR: dir,
      PM_E2E_CREDENTIALS: join(dir, "playwright.json"),
    };
    let child;
    t.after(async () => {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exit = once(child, "exit");
        child.kill();
        await exit;
      }
      await rm(dir, { recursive: true, force: true });
    });
    await promisify(execFile)(process.execPath, [cli, "--seed-only"], { env });
    const accounts = JSON.parse(await readFile(env.PM_E2E_CREDENTIALS, "utf8"));
    assert.equal(Object.keys(accounts).length, 10);
    child = spawn(process.execPath, [cli], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let base;
    for await (const line of createInterface({ input: child.stdout })) {
      if (line.startsWith("API listening at ")) {
        base = line.substring("API listening at ".length);
        break;
      }
    }
    assert.ok(base);
    const pre = await fetch(base + "/auth/csrf"),
      csrf = (await pre.json()).csrfToken;
    const headers = {
      origin,
      "x-csrf-token": csrf,
      cookie: pre.headers.getSetCookie()[0].split(";")[0],
      "content-type": "application/json",
    };
    const body = JSON.stringify(accounts.manager);
    assert.equal(
      (
        await fetch(base + "/auth/login", {
          method: "POST",
          headers: { ...headers, origin: "http://localhost:5173" },
          body,
        })
      ).status,
      403,
    );
    const login = await fetch(base + "/auth/login", {
      method: "POST",
      headers,
      body,
    });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).role, "manager");
  },
);

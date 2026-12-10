import { mkdtemp, mkdir, cp, writeFile, readdir, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { pathToFileURL } from "node:url";
import { database } from "../apps/api/database.ts";
import { seed } from "../apps/api/accounts.mjs";
import { token } from "../apps/api/security.ts";
import { build } from "../apps/api/server.mjs";
const root = resolve("."),
  web = join(root, "apps/web"),
  modules = createRequire(join(web, "package.json"));
await mkdir(".local", { recursive: true, mode: 0o700 });
const scratch = await mkdtemp(join(root, ".local", "browser-")),
  file = join(scratch, "test.sqlite");
const db = database(file, true);
const accounts = await seed(db);
db.close();
await writeFile(
  join(scratch, "credentials.json"),
  JSON.stringify(
    Object.fromEntries(
      Object.entries(accounts).map(([k, { email, password }]) => [
        k,
        { email, password },
      ]),
    ),
  ),
  { mode: 0o600 },
);
const portProbe = createServer();
await new Promise((r) => portProbe.listen(0, "127.0.0.1", r));
const port = portProbe.address().port;
await new Promise((r) => portProbe.close(r));
const origin = "http://127.0.0.1:" + port,
  app = await build({ file, secret: token(), origin });
let preview;
try {
  const api = await app.listen({ host: "127.0.0.1", port: 0 });
  const vite = await import(pathToFileURL(modules.resolve("vite")).href);
  preview = await vite.preview({
    root: web,
    configFile: false,
    preview: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      proxy: { "/api": { target: api, changeOrigin: false } },
    },
    logLevel: "error",
  });
  const health = await fetch(origin + "/api/v1/health/ready");
  if (!health.ok) throw Error("Proxy readiness failed");
  await mkdir(join(scratch, "apps/web"), { recursive: true });
  await cp(join(root, "tests/e2e"), join(scratch, "tests/e2e"), {
    recursive: true,
  });
  if (
    !(await readdir(join(scratch, "tests/e2e"))).some((f) =>
      f.endsWith(".spec.ts"),
    )
  )
    throw Error("Frontend browser specs absent");
  await writeFile(
    join(scratch, "package.json"),
    JSON.stringify({ type: "module" }),
  );
  // Keep browser storage states and test reports isolated from the frontend owner's run.
  await writeFile(
    join(scratch, "apps/web/playwright.config.ts"),
    `export default {testDir:'../../tests/e2e',globalSetup:'../../tests/e2e/global-setup.ts',workers:1,retries:1,reporter:${JSON.stringify(process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list")},use:{baseURL:${JSON.stringify(origin)},channel:${JSON.stringify(process.env.PM_E2E_BROWSER ?? "chrome")}}}`,
  );
  const cli = modules.resolve("@playwright/test/cli");
  const code = await new Promise((res, rej) => {
    const child = spawn(process.execPath, [cli, "test"], {
      cwd: join(scratch, "apps/web"),
      stdio: "inherit",
      env: {
        ...process.env,
        PM_E2E_BASE_URL: origin,
        PM_E2E_CREDENTIALS: join(scratch, "credentials.json"),
      },
    });
    child.on("exit", res).on("error", rej);
  });
  if (code !== 0) process.exitCode = 1;
} finally {
  if (preview) await preview.close();
  await app.close();
  await rm(scratch, { recursive: true, force: true });
}

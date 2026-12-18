import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";
import { contractResponse, assertSchema } from "./conformance.mjs";

test("reporter invitation, scoped submission, atomic evidence and removal", async (t) => {
  assertSchema(
    { $ref: "#/components/schemas/BugReport" },
    JSON.parse(
      readFileSync(
        new URL(
          "../../../packages/contracts/fixtures/bug-report.json",
          import.meta.url,
        ),
      ),
    ),
  );
  const dir = mkdtempSync(join(tmpdir(), "pm-bugs-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true),
    accounts = await seed(db),
    app = await build({ file, origin, secret: token() });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const ceo = await login(app, accounts.ceo),
    manager = await login(app, accounts.manager);
  async function api(headers, path, payload, status = 200) {
    const method = payload === undefined ? "GET" : "POST";
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers,
      payload,
    });
    assert.equal(res.statusCode, status, path + " " + res.body);
    return contractResponse(method, path, res);
  }
  const invite = {
    domain: "software",
    role: "bug_reporter",
    name: "Reporter",
    email: "bugs@dev.invalid",
  };
  await api(ceo, "/users/invite", { ...invite, specialty: "backend" }, 400);
  const user = await api(ceo, "/users/invite", invite);
  const pre = await app.inject("/api/v1/auth/csrf"),
    password = token();
  await api(
    {
      origin,
      cookie: "pm_pre=" + pre.cookies[0].value,
      "x-csrf-token": pre.json().csrfToken,
    },
    "/auth/redeem",
    { token: user.token, password },
  );
  const reporter = await login(app, { ...invite, password });
  const me = await api(reporter, "/auth/me");
  assert.equal(me.canReportBugs, true);
  assert.equal(me.canAccessSoftware, false);
  assert.equal(me.specialty, null);
  const p = await api(manager, "/projects", { key: "BUG", name: "Product" });
  const project = "/projects/" + p.id,
    projects = "/bugs/projects",
    reports = projects + "/" + p.id + "/reports";
  assert.deepEqual((await api(reporter, projects)).items, []);
  await api(reporter, reports, undefined, 404);
  assert.ok(
    (await api(manager, project + "/member-candidates")).items.some(
      (u) => u.id === user.id,
    ),
  );
  let added = await api(manager, project + "/members", {
    userId: user.id,
    expectedVersion: p.version,
  });
  assert.deepEqual((await api(reporter, projects)).items, [
    { id: p.id, key: p.key, name: p.name },
  ]);
  for (const path of [
    "/projects",
    project,
    project + "/members",
    project + "/tasks",
    "/events",
    "/dashboard",
    "/users",
  ])
    await api(reporter, path, undefined, 403);
  await api(reporter, project + "/tasks", { title: "Forbidden" }, 403);
  await api(
    manager,
    project + "/tasks",
    { title: "Forbidden", assigneeId: user.id },
    404,
  );
  const key = randomUUID();
  async function send(
    bytes,
    status = 200,
    k = randomUUID(),
    type = "text/plain",
    name = "code.txt",
    headers = reporter,
  ) {
    const form = new FormData();
    form.set("feature", "Cart");
    form.set("title", "Wrong subtotal");
    form.set("description", "Add two items.");
    if (bytes) form.set("file", new Blob([bytes], { type }), name);
    const req = new Request("http://localhost", { method: "POST", body: form });
    return api(
      {
        ...headers,
        "content-type": req.headers.get("content-type"),
        "idempotency-key": k,
      },
      reports,
      Buffer.from(await req.arrayBuffer()),
      status,
    );
  }
  await send(Buffer.from("bad"), 400, randomUUID(), "image/png", "fake.png");
  await send(Buffer.alloc(5000000, 65), 413);
  await send(null, 403, randomUUID(), "text/plain", "code.txt", manager);
  assert.equal(db.prepare("SELECT count(*) n FROM tasks").get().n, 0);
  const png = await sharp({
    create: { width: 4, height: 4, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const sendImage = (status = 200) =>
    send(png, status, key, "image/png", "paste.png");
  const bug = await sendImage();
  assert.equal(bug.number, 1);
  assert.equal(bug.hasAttachment, true);
  assert.deepEqual(await sendImage(), bug);
  await send(null, 409, key);
  assert.equal(readdirSync(join(dir, "uploads")).length, 1);
  const task = "/tasks/" + bug.id;
  await api(reporter, task, undefined, 403);
  const full = await api(manager, task);
  assert.equal(full.type, "bug");
  assert.equal(full.state, "backlog");
  assert.match(full.description, /Cart/);
  const attachment = (await api(manager, task + "/attachments")).items[0];
  assert.equal(attachment.contentType, "image/png");
  const download = task + "/attachments/" + attachment.id;
  await api(reporter, download, undefined, 403);
  const image = await app.inject({
    url: "/api/v1" + download,
    headers: manager,
  });
  assert.equal(image.statusCode, 200);
  assert.equal((await sharp(image.rawPayload).metadata()).format, "png");
  await send(Buffer.alloc(4999999, 65));
  await send(null);
  assert.equal((await api(reporter, reports)).items.length, 3);
  const other = await api(ceo, "/users/invite", {
    ...invite,
    email: "other@dev.invalid",
  });
  const auth = await app.inject("/api/v1/auth/csrf");
  await api(
    {
      origin,
      cookie: "pm_pre=" + auth.cookies[0].value,
      "x-csrf-token": auth.json().csrfToken,
    },
    "/auth/redeem",
    { token: other.token, password },
  );
  const second = await login(app, { email: "other@dev.invalid", password });
  added = await api(ceo, project + "/members", {
    userId: other.id,
    expectedVersion: added.version,
  });
  assert.deepEqual((await api(second, reports)).items, []);
  assert.equal(
    (
      await api(
        ceo,
        "/users/" + user.id + "/role",
        {
          role: "junior",
          expectedVersion: db
            .prepare("SELECT version FROM users WHERE public_id=?")
            .get(user.id).version,
        },
        409,
      )
    ).error.code,
    "REMOVE_MEMBERSHIP_FIRST",
  );
  await api(ceo, project + "/members/" + user.id + "/remove", {
    expectedVersion: added.version,
  });
  await api(reporter, reports, undefined, 404);
  await sendImage(404);
  assert.equal(db.prepare("SELECT count(*) n FROM bug_reports").get().n, 3);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

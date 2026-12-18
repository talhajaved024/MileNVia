import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { closeDueBugs } from "../bug-workflow.mjs";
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
    const method =
      payload === undefined ? "GET" : path.endsWith("/plan") ? "PATCH" : "POST";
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
  const reopen = reports + "/" + bug.id + "/reopen";
  assert.equal(bug.canReopen, false);
  await api(
    reporter,
    reopen,
    { expectedVersion: bug.version, reason: "Still broken" },
    409,
  );
  assert.equal(bug.hasAttachment, true);
  assert.deepEqual(await sendImage(), bug);
  await send(null, 409, key);
  assert.equal(readdirSync(join(dir, "uploads")).length, 1);
  const task = "/tasks/" + bug.id;
  await api(reporter, task, undefined, 403);
  const full = await api(manager, task);
  assert.equal(full.type, "bug");
  assert.equal(full.assigneeId, me.id);
  assert.equal(full.assigneeName, me.name);
  assert.equal(bug.assigneeName, me.name);
  assert.equal(full.board, "bugs");
  assert.deepEqual(full.allowedStates, ["todo"]);
  assert.equal(
    (await api(manager, project + "/tasks?board=bugs&state=backlog&sort=rank"))
      .items[0].assigneeName,
    me.name,
  );
  assert.equal(
    (await api(manager, project + "/tasks?board=tasks")).items.length,
    0,
  );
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
  const another = await send(null);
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
  const discussion = reports + "/" + bug.id + "/comments";
  const teamNote = await api(manager, task + "/comments", {
    body: "Can you confirm the steps?",
  });
  const thread = await api(reporter, discussion);
  assert.equal(thread.items[0].id, teamNote.id);
  assert.ok(thread.items[0].authorName);
  const reply = {
    parentId: teamNote.id,
    body: "Yes, both items are in the cart.",
  };
  const headers = { ...reporter, "idempotency-key": randomUUID() };
  const sent = await api(headers, discussion, reply);
  assert.equal(sent.authorName, me.name);
  assert.deepEqual(await api(headers, discussion, reply), sent);
  await api(headers, discussion, { body: "Different" }, 409);
  await api(second, discussion, undefined, 404);
  await api(second, discussion, reply, 404);
  await api(reporter, reports + "/" + another.id + "/comments", reply, 404);
  await api(reporter, discussion, { body: "Hi", state: "done" }, 400);
  const comments = (await api(manager, task + "/comments")).items;
  assert.equal(comments.length, 2);
  assert.equal(comments[1].parentId, teamNote.id);
  assert.equal(
    (await api(reporter, reports)).items.find((r) => r.id === bug.id)
      .commentCount,
    2,
  );
  let current = full;
  const transition = async (state, reason) =>
    (current = await api(manager, task + "/transition", {
      state,
      expectedVersion: current.version,
      ...(reason ? { reason } : {}),
    }));
  await api(
    manager,
    task + "/transition",
    { state: "done", expectedVersion: 1 },
    409,
  );
  const flow = await api(manager, project + "/workflow");
  current = await api(manager, task + "/move", {
    columnId: flow.columns.find((c) => c.category === "todo").id,
    expectedVersion: 1,
  });
  await transition("active");
  await transition("review");
  const deadline = current.autoCloseAt;
  assert.equal(
    deadline,
    db.prepare("SELECT updated_at FROM tasks WHERE public_id=?").get(bug.id)
      .updated_at + 86400000,
  );
  for (const state of ["done", "active"])
    await api(
      reporter,
      task + "/transition",
      { state, expectedVersion: current.version, reason: "Cannot change" },
      403,
    );
  await api(reporter, discussion, { body: "Follow-up after resolution" });
  assert.equal((await api(manager, task)).autoCloseAt, deadline);
  assert.equal(closeDueBugs(db, deadline - 1), 0);
  const reopenBody = {
    expectedVersion: current.version,
    reason: "Still failing with two items",
  };
  assert.equal(
    (await api(reporter, reports)).items.find((r) => r.id === bug.id).canReopen,
    true,
  );
  await api(second, reopen, reopenBody, 404);
  await api(manager, reopen, reopenBody, 403);
  await api(reporter, reopen, { ...reopenBody, state: "done" }, 400);
  await api(reporter, reopen, { ...reopenBody, reason: "  " }, 400);
  const reopened = await api(reporter, reopen, reopenBody);
  assert.equal(reopened.state, "active");
  assert.equal(reopened.canReopen, false);
  assert.equal(reopened.autoCloseAt, null);
  assert.equal(reopened.version, current.version + 1);
  assert.equal(
    (await api(reporter, reopen, reopenBody, 409)).error.code,
    "STALE_VERSION",
  );
  const followUp = (await api(manager, task + "/comments")).items.filter(
    (r) => r.body === reopenBody.reason,
  );
  assert.equal(followUp.length, 1);
  assert.equal(followUp[0].authorId, me.id);
  current = await api(manager, task);
  assert.equal(
    current.columnId,
    flow.columns.find((c) => c.category === "active").id,
  );
  assert.equal(current.autoCloseAt, null);
  assert.equal(closeDueBugs(db, deadline), 0);
  await transition("review");
  await transition("done");
  assert.equal(current.autoCloseAt, null);
  assert.equal(closeDueBugs(db, deadline + 86400000), 0);
  assert.equal(
    (
      await api(reporter, reopen, {
        ...reopenBody,
        expectedVersion: current.version,
      })
    ).state,
    "active",
  );
  current = await api(manager, task);
  await transition("review");
  assert.equal(closeDueBugs(db, current.autoCloseAt), 1);
  assert.equal(closeDueBugs(db, current.autoCloseAt), 0);
  const closed = await api(manager, task);
  assert.equal(closed.state, "done");
  assert.equal(closed.version, current.version + 1);
  assert.equal(closed.autoCloseAt, null);
  assert.equal(
    closed.columnId,
    flow.columns.find((c) => c.category === "done").id,
  );
  const afterTimeout = await api(reporter, reopen, {
    ...reopenBody,
    expectedVersion: closed.version,
  });
  assert.equal(afterTimeout.state, "active");
  assert.equal(afterTimeout.assigneeName, me.name);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM audit_logs WHERE action='reopenBug'")
      .get().n,
    3,
  );
  const history = (await api(manager, task + "/history")).items;
  assert.equal(
    history.filter((e) => e.type === "reopenBug" && e.actorId === me.id).length,
    3,
  );
  assert.equal(history.find((e) => e.type === "autoCloseBug").actorId, null);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM audit_logs WHERE action='autoCloseBug'")
      .get().n,
    1,
  );
  // Exercise the worker against an overdue persisted deadline in an isolated installation.
  const pending = await send(null);
  const pendingPath = "/tasks/" + pending.id;
  for (const [i, state] of ["todo", "active", "review"].entries())
    await api(manager, pendingPath + "/transition", {
      state,
      expectedVersion: i + 1,
    });
  db.prepare("UPDATE tasks SET auto_close_at=? WHERE public_id=?").run(
    Date.now() - 1,
    pending.id,
  );
  const getPending = db.prepare("SELECT state FROM tasks WHERE public_id=?");
  for (
    let attempt = 0;
    attempt < 120 && getPending.get(pending.id).state !== "done";
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await api(manager, pendingPath)).state, "done");
  assert.equal((await api(reporter, reports)).items[0].state, "done");
  await api(
    ceo,
    project + "/members/" + user.id + "/remove",
    { expectedVersion: added.version },
    409,
  );
  for (const r of (await api(reporter, reports)).items.filter(
    (r) => r.state !== "done",
  )) {
    await api(manager, "/tasks/" + r.id + "/plan", {
      assigneeId: p.ownerId,
      expectedVersion: r.version,
    });
  }
  assert.equal(
    (await api(reporter, reports)).items.find((r) => r.id === another.id)
      .assigneeName,
    (await api(manager, "/auth/me")).name,
  );
  await api(ceo, project + "/members/" + user.id + "/remove", {
    expectedVersion: added.version,
  });
  await api(reporter, reports, undefined, 404);
  await sendImage(404);
  await api(reporter, discussion, undefined, 404);
  await api(
    reporter,
    reports + "/" + pending.id + "/reopen",
    { expectedVersion: 5, reason: "Still broken" },
    404,
  );
  await api(headers, discussion, reply, 404);
  assert.equal(db.prepare("SELECT count(*) n FROM bug_reports").get().n, 4);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

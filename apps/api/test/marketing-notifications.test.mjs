import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { build } from "../server.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";
import { contractResponse } from "./conformance.mjs";

test("marketing notifications reach the people on a task, stay inside the department and stream live", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-mkt-notify-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    app = await build({ file, secret: token(), origin }),
    url = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const manager = "marketing_manager",
    owner = "marketing_contributor";
  const h = {};
  for (const role of ["ceo", manager, owner, "junior"])
    h[role] = await login(app, accounts[role]);
  async function api(role, method, path, payload, status = 200) {
    const r = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: h[role],
      payload,
    });
    assert.equal(r.statusCode, status, method + " " + path + " " + r.body);
    return contractResponse(method, path, r);
  }
  const inbox = async (role) =>
    (await api(role, "GET", "/marketing/notifications")).items;
  // Reads one live stream until `pattern` appears or `ms` passes; returns the text seen.
  async function stream(role, pattern, ms, during) {
    const abort = new AbortController(),
      res = await fetch(url + "/api/v1/events", {
        headers: h[role],
        signal: abort.signal,
      });
    assert.equal(res.status, 200);
    const reader = res.body.getReader(),
      decoder = new TextDecoder();
    let seen = "";
    const deadline = Date.now() + ms;
    await during?.();
    try {
      while (Date.now() < deadline && !pattern.test(seen)) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise((r) => setTimeout(r, deadline - Date.now(), null)),
        ]);
        if (!chunk || chunk.done) break;
        seen += decoder.decode(chunk.value);
      }
    } finally {
      abort.abort();
    }
    return seen;
  }

  const hc = await api(manager, "POST", "/marketing/brands", {
    code: "HC",
    name: "Hope Club",
  });
  // The CEO hands a brand to the manager: the manager is told.
  await api("ceo", "POST", "/marketing/brands", {
    code: "OT",
    name: "Other",
    managerId: accounts[manager].id,
  });
  const task = await api(
      manager,
      "POST",
      "/marketing/brands/" + hc.id + "/tasks",
      {
        title: "Content calendar",
        ownerIds: [accounts[owner].id],
      },
    ),
    item = "/marketing/tasks/" + task.id;
  let mine = await inbox(owner);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].type, "task_assigned");
  assert.equal(mine[0].taskId, task.id);
  assert.equal(mine[0].taskCode, "HC-001");
  assert.equal(mine[0].actorName, manager);

  // The owner moves the task: the manager (creator, assigner, brand manager) gets one notification, the owner none.
  await api(owner, "PATCH", item, { expectedVersion: 1, status: "in_review" });
  const managed = await inbox(manager);
  assert.deepEqual(
    managed.map((n) => [n.type, n.status, n.brandName]),
    [
      ["status_changed", "in_review", "Hope Club"],
      ["brand_assigned", null, "Other"],
    ],
  );
  assert.equal((await inbox(owner)).length, 1);

  // Reading is per recipient.
  await api(
    owner,
    "POST",
    "/marketing/notifications/" + managed[0].id + "/read",
    undefined,
    404,
  );
  await api(
    manager,
    "POST",
    "/marketing/notifications/" + managed[0].id + "/read",
  );
  assert.equal((await inbox(manager))[0].read, true);

  // Departments never mix: the CEO's software inbox holds no marketing changes, and software people cannot read
  // the marketing inbox.
  assert.equal((await api("ceo", "GET", "/notifications")).items.length, 0);
  assert.equal((await inbox("ceo")).length, 0);
  await api("junior", "GET", "/marketing/notifications", undefined, 403);
  const event = db.prepare("SELECT id FROM marketing_events LIMIT 1").get().id,
    junior = db
      .prepare("SELECT id FROM users WHERE public_id=?")
      .get(accounts.junior.id).id;
  assert.throws(
    () =>
      db
        .prepare(
          "INSERT INTO marketing_notifications(public_id,recipient_id,event_id) VALUES('x',?,?)",
        )
        .run(junior, event),
    /software account/,
  );

  // Live: the owner's stream carries the manager's change; a software stream never carries marketing changes.
  const live = await stream(owner, /event: marketing\.changed/, 8000, () =>
    api(manager, "PATCH", item, { expectedVersion: 2, remarks: "Draft ready" }),
  );
  assert.match(
    live,
    /event: marketing\.changed\ndata: \{"brandId":"[^"]+","taskId":"[^"]+"\}/,
  );
  const softwareLive = await stream("junior", /marketing/, 4000, () =>
    api(manager, "PATCH", item, { expectedVersion: 3, remarks: "Final" }),
  );
  assert.doesNotMatch(softwareLive, /marketing/);

  // A removed owner is told, but the notice no longer links to a task they cannot open.
  await api(manager, "PATCH", item, { expectedVersion: 4, ownerIds: [] });
  mine = await inbox(owner);
  assert.equal(mine[0].type, "task_assigned");
  assert.equal(mine[0].taskId, null);
  assert.equal(mine[0].taskCode, "HC-001");
});

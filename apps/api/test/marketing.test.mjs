import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { build } from "../server.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";
import { contractResponse } from "./conformance.mjs";

test("marketing tracker preserves partial rows, shared ownership and department boundaries", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-marketing-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    app = await build({ file, secret: token(), origin });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const h = {};
  for (const [role, a] of Object.entries(accounts))
    h[role] = await login(app, a);
  async function api(role, method, path, payload, status = 200, extra = {}) {
    const r = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: { ...h[role], ...extra },
      payload,
    });
    assert.equal(r.statusCode, status, method + " " + path + " " + r.body);
    return contractResponse(method, path, r);
  }
  async function invite(role, name) {
    const email = name + "@dev.invalid",
      password = token();
    const v = await api("ceo", "POST", "/users/invite", { name, email, role });
    const pre = await app.inject("/api/v1/auth/csrf");
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/redeem",
      headers: {
        origin,
        cookie: "pm_pre=" + pre.cookies[0].value,
        "x-csrf-token": pre.json().csrfToken,
      },
      payload: { token: v.token, password },
    });
    assert.equal(res.statusCode, 200, res.body);
    h[name] = await login(app, { email, password });
    return v.id;
  }
  const manager = "marketing_manager",
    owner = "marketing_contributor",
    brands = "/marketing/brands";
  const other = await invite(manager, "ManagerB"),
    second = await invite(owner, "CoOwner");
  const b = await api(manager, "POST", brands, {
    code: "HC",
    name: "Hope Club",
  });
  const path = brands + "/" + b.id,
    tasks = path + "/tasks";
  await api("ceo", "POST", brands, {
    name: "Other",
    code: "SU",
    managerId: other,
  });
  const draft = await api(manager, "POST", tasks, { title: "Landing page" });
  assert.equal(draft.taskCode, "HC-001");
  assert.equal(draft.progress, null);
  assert.deepEqual(draft.owners, []);
  const data = {
    title: "Content calendar",
    description: "59 static posts",
    ownerIds: [accounts[owner].id, second],
    assignedDate: "2026-12-01",
    deadline: "2026-12-15",
    remarks: "12 posts approved",
    progress: 20,
    status: "in_progress",
    priority: "high",
  };
  const key = { "idempotency-key": randomUUID() };
  const task = await api(manager, "POST", tasks, data, 200, key),
    item = "/marketing/tasks/" + task.id;
  assert.equal(task.taskCode, "HC-002");
  assert.equal(task.assignedBy.id, accounts[manager].id);
  assert.equal((await api(manager, "POST", tasks, data, 200, key)).id, task.id);
  assert.deepEqual(
    task.owners.map((o) => o.id).sort(),
    [accounts[owner].id, second].sort(),
  );
  const head = "marketing_department_manager";
  assert.equal((await api(head, "GET", "/auth/me")).canOverseeMarketing, true);
  await api(head, "GET", "/analytics/software", undefined, 403);
  await api("junior", "GET", "/marketing/analytics", undefined, 403);
  assert.equal((await api(head, "GET", brands)).items.length, 2);
  assert.equal(task.creatorId, accounts[manager].id);
  assert.equal((await api(owner, "GET", item)).canDelete, false);
  await api(owner, "DELETE", item, { expectedVersion: 1 }, 403);
  const totals = await api(head, "GET", "/marketing/analytics?limit=1");
  assert.equal(totals.total, 2);
  assert.equal(totals.unassigned, 1);
  assert.equal(totals.items.length, 1);
  assert.equal(totals.hasMore, true);
  assert.deepEqual(totals.byStatus, [
    { status: "in_progress", count: 1 },
    { status: "unspecified", count: 1 },
  ]);
  const personal = await api(owner, "GET", "/marketing/analytics");
  assert.deepEqual(
    personal.items.map((u) => u.userId),
    [accounts[owner].id],
  );
  assert.equal(personal.total, 1);
  assert.equal((await api("ManagerB", "GET", "/marketing/analytics")).total, 0);
  for (const who of [owner, "CoOwner"]) {
    assert.equal((await api(who, "GET", brands)).items.length, 1);
    assert.deepEqual(
      (await api(who, "GET", tasks)).items.map((i) => i.id),
      [task.id],
    );
    await api(who, "GET", "/marketing/tasks/" + draft.id, undefined, 404);
    await api(who, "GET", "/marketing/people", undefined, 403);
    await api(who, "PATCH", item, { expectedVersion: 1, ownerIds: [] }, 403);
  }
  for (const role of [manager, owner]) {
    const me = await api(role, "GET", "/auth/me");
    assert.equal(me.canAccessMarketing, true);
    assert.equal(me.canAccessSoftware, false);
    for (const path of [
      "/projects",
      "/search?q=Secret",
      "/dashboard",
      "/notifications",
      "/users",
    ])
      await api(role, "GET", path, undefined, 403);
  }
  for (const role of ["manager", "team_lead", "senior", "junior", "trainee"]) {
    await api(role, "GET", brands, undefined, 403);
    await api(role, "GET", "/marketing/notifications", undefined, 403);
    await api(role, "GET", item, undefined, 403);
  }
  await api("ManagerB", "GET", path, undefined, 404);
  await api(
    "ManagerB",
    "PATCH",
    item,
    { expectedVersion: 1, title: "Foreign edit" },
    404,
  );
  assert.equal((await api("ceo", "GET", brands)).items.length, 2);
  assert.ok(
    (await api(manager, "GET", "/marketing/people?q=CoOwner")).items.some(
      (p) => p.id === second,
    ),
  );
  assert.ok(
    (await api("ceo", "GET", "/marketing/people?purpose=manager")).items.some(
      (p) => p.id === other,
    ),
  );
  await api(
    manager,
    "PATCH",
    item,
    {
      expectedVersion: 1,
      title: "Rolled back",
      ownerIds: [accounts.junior.id],
    },
    400,
  );
  await api(
    manager,
    "PATCH",
    item,
    { expectedVersion: 1, deadline: "2026-11-01" },
    400,
  );
  await api(owner, "PATCH", item, { expectedVersion: 1, progress: 101 }, 400);
  await api(
    owner,
    "PATCH",
    item,
    { expectedVersion: 1, link: "javascript:void(0)" },
    400,
  );
  await api(
    "ceo",
    "POST",
    "/users/" + accounts[manager].id + "/deactivate",
    { expectedVersion: 1 },
    409,
  );
  const updated = await api("CoOwner", "PATCH", item, {
    expectedVersion: 1,
    status: "completed",
    progress: 90,
    remarks: "Approved",
    link: "https://example.com/asset",
  });
  assert.equal(updated.title, data.title);
  assert.equal(updated.progress, 90);
  assert.equal(updated.completionDate, null);
  await api(owner, "PATCH", item, { expectedVersion: 1, progress: 70 }, 409);
  await api(manager, "PATCH", item, { expectedVersion: 2, ownerIds: [second] });
  await api(owner, "GET", item, undefined, 404);
  assert.equal((await api(owner, "GET", brands)).items.length, 0);
  await api("ceo", "PATCH", path, { expectedVersion: 1, managerId: other });
  assert.equal((await api(manager, "GET", path)).canManage, false);
  await api(manager, "POST", tasks, data, 403, key);
  await api("ManagerB", "GET", item);
  const unrelated = await api("ManagerB", "POST", tasks, {
    title: "Another manager's task",
  });
  await api(manager, "GET", "/marketing/tasks/" + unrelated.id, undefined, 404);
  const review = await api("CoOwner", "PATCH", item, {
    expectedVersion: 3,
    status: "in_review",
    remarks: "Ready to review",
    link: "https://example.com/review",
  });
  assert.equal(review.status, "in_review");
  const revised = await api(manager, "PATCH", item, {
    expectedVersion: review.version,
    title: "Revised creative",
  });
  await api(manager, "DELETE", item, { expectedVersion: review.version }, 409);
  await api(manager, "DELETE", item, { expectedVersion: revised.version });
  await api("ceo", "GET", item, undefined, 404);
  assert.equal((await api("CoOwner", "GET", brands)).items.length, 0);
  assert.equal((await api(head, "GET", "/marketing/analytics")).total, 2);
  await api(head, "DELETE", "/marketing/tasks/" + unrelated.id, {
    expectedVersion: 1,
  });
  const sw = await api("ceo", "POST", "/projects", {
    key: "DATA",
    name: "Analytics",
  });
  const swBase = "/projects/" + sw.id;
  await api("ceo", "POST", swBase + "/members", {
    expectedVersion: 1,
    userId: accounts.junior.id,
  });
  const assigned = await api("ceo", "POST", swBase + "/tasks", {
    title: "Assigned",
    assigneeId: accounts.junior.id,
  });
  await api("ceo", "POST", swBase + "/tasks", { title: "Open" });
  const software = await api("ceo", "GET", "/analytics/software");
  assert.equal(software.total, 2);
  assert.equal(software.unassigned, 1);
  assert.deepEqual(
    software.items.map((u) => u.userId),
    [accounts.junior.id],
  );
  assert.deepEqual(software.byStatus, [{ status: assigned.state, count: 2 }]);
  assert.equal((await api("junior", "GET", "/analytics/software")).total, 1);
  assert.equal((await api("manager", "GET", "/analytics/software")).total, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

import { test } from "node:test";
import { contractResponse } from "./conformance.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { database, transaction } from "../database.ts";
import { seed } from "../accounts.mjs";
import { build } from "../server.mjs";
import { token } from "../security.ts";
import { snapshot, restore, verify } from "../recovery.mjs";
import { login, origin } from "./login.mjs";
test("SQLite, six role workflow, rejection, contention, recovery and revocation", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-check-"));
  const file = join(dir, "test.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    secret = token();
  const app = await build({ file, secret, origin });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const h = {};
  for (const [r, a] of Object.entries(accounts)) h[r] = await login(app, a);
  const api = async (role, method, path, payload, status = 200, extra = {}) => {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: { ...h[role], ...extra },
      payload,
    });
    assert.equal(res.statusCode, status, method + " " + path + " " + res.body);
    return contractResponse(method, path, res);
  };
  const spec = JSON.parse(
    readFileSync(
      new URL("../../../packages/contracts/openapi.yaml", import.meta.url),
    ),
  );
  for (const [path, ops] of Object.entries(spec.paths))
    for (const [method, op] of Object.entries(ops)) {
      if (!op.security.length) continue;
      const response = await app.inject({
        method,
        url: "/api/v1" + path.replace(/\{\w+\}/g, randomUUID()),
      });
      assert.ok([400, 401, 403].includes(response.statusCode), op.operationId);
    }
  assert.equal((await api("ceo", "GET", "/auth/me")).role, "ceo");
  const p = await api("manager", "POST", "/projects", {
    name: "Release",
    key: "DEV",
  });
  const root = "/projects/" + p.id;
  const leadPicker = await api(
    "manager",
    "GET",
    root + "/member-candidates?purpose=lead",
  );
  assert.deepEqual(
    leadPicker.items.map((person) => person.id),
    [accounts.team_lead.id],
  );
  const profile = "/users/" + accounts.senior.id + "/specialty";
  await api(
    "manager",
    "PATCH",
    profile,
    { expectedVersion: 1, specialty: "frontend" },
    403,
  );
  await api(
    "ceo",
    "PATCH",
    profile,
    { expectedVersion: 1, specialty: "root" },
    400,
  );
  const updated = await api("ceo", "PATCH", profile, {
    expectedVersion: 1,
    specialty: "ui_ux",
  });
  assert.equal(updated.specialty, "ui_ux");
  await api(
    "ceo",
    "PATCH",
    profile,
    { expectedVersion: 1, specialty: null },
    409,
  );
  const staffing = await api(
    "manager",
    "GET",
    root + "/member-candidates?q=senior",
  );
  assert.equal(staffing.items[0].specialty, "ui_ux");
  assert.equal(staffing.items[0].activeProjectCount, 0);
  assert.equal((await api("senior", "GET", "/auth/me")).specialty, "ui_ux");
  assert.equal(
    (
      await api("ceo", "PATCH", profile, {
        expectedVersion: updated.version,
        specialty: null,
      })
    ).specialty,
    null,
  );
  await api("junior", "GET", root, undefined, 404);
  await api("senior", "POST", "/projects", { name: "Other", key: "OTH" }, 403);
  await api(
    "ceo",
    "POST",
    "/projects",
    { name: "Other", key: "OTH", role: "ceo" },
    400,
  );
  await api("ceo", "POST", "/projects", { name: "Other", key: "OTH" }, 403, {
    origin: "http://localhost:9999",
  });
  await api("ceo", "POST", "/projects", { name: "Other", key: "OTH" }, 403, {
    "x-csrf-token": "invalid",
  });
  let version = 1;
  await api("manager", "PATCH", root, {
    expectedVersion: version++,
    teamLeadId: accounts.team_lead.id,
  });
  for (const r of ["senior", "junior", "trainee"])
    await api("manager", "POST", root + "/members", {
      expectedVersion: version++,
      userId: accounts[r].id,
    });
  const other = await api("senior", "POST", root + "/tasks", {
    title: "Team only",
  });
  const payload = {
      title: "Release task",
      assigneeId: accounts.trainee.id,
      reviewerId: accounts.senior.id,
    },
    key = { "idempotency-key": randomUUID() };
  const task = await api("senior", "POST", root + "/tasks", payload, 200, key);
  assert.equal(
    (await api("senior", "POST", root + "/tasks", payload, 200, key)).id,
    task.id,
  );
  await api(
    "senior",
    "POST",
    root + "/tasks",
    { ...payload, title: "Changed" },
    409,
    key,
  );
  const taskPath = "/tasks/" + task.id;
  for (const role of Object.keys(h)) {
    if (role.startsWith("marketing_") || role === "bug_reporter") {
      await api(role, "GET", root, undefined, 403);
      continue;
    }
    const dto = await api(role, "GET", root);
    assert.deepEqual(
      [
        dto.canCreateTask,
        dto.canPlanSprint,
        dto.canManageSprint,
        dto.canConfigureWorkflow,
        dto.canExport,
      ],
      [
        role !== "trainee",
        ["ceo", "manager", "team_lead", "senior"].includes(role),
        ["ceo", "manager", "team_lead"].includes(role),
        ["ceo", "manager"].includes(role),
        true,
      ],
      role,
    );
  }
  const invalid = await api(
    "ceo",
    "POST",
    "/projects",
    { name: "", key: "x" },
    400,
  );
  assert.deepEqual(invalid.error.details.sort(), [
    "/key: pattern",
    "/name: minLength",
  ]);
  for (const sort of ["number", "rank", "updated", "due"]) {
    const first = await api(
      "senior",
      "GET",
      root + "/tasks?limit=1&sort=" + sort,
    );
    const next = await api(
      "senior",
      "GET",
      root + "/tasks?limit=1&sort=" + sort + "&cursor=" + first.nextCursor,
    );
    assert.deepEqual(
      new Set([first.items[0].id, next.items[0].id]),
      new Set([task.id, other.id]),
    );
    assert.equal(next.hasMore, false);
  }
  await api("trainee", "GET", "/tasks/" + other.id, undefined, 404);
  assert.equal((await api("trainee", "GET", root + "/tasks")).items.length, 1);
  assert.equal(
    (await api("trainee", "GET", root + "/reports/progress")).total,
    1,
  );
  await api("trainee", "GET", root + "/members", undefined, 403);
  const page = await api("senior", "GET", root + "/tasks?limit=1");
  assert.ok(page.hasMore);
  assert.equal(
    (await api("senior", "GET", root + "/tasks?cursor=" + page.nextCursor))
      .items[0].id,
    task.id,
  );
  await api(
    "trainee",
    "GET",
    root + "/tasks?cursor=" + page.nextCursor,
    undefined,
    400,
  );
  await api(
    "junior",
    "PATCH",
    taskPath,
    { expectedVersion: 1, title: "Restricted" },
    403,
  );
  const race = await Promise.all(
    [1, 2].map(() =>
      app.inject({
        method: "PATCH",
        url: "/api/v1" + taskPath,
        headers: h.trainee,
        payload: { title: "Edited", expectedVersion: 1 },
      }),
    ),
  );
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
  for (const [i, state] of ["todo", "active", "review"].entries())
    await api("trainee", "POST", taskPath + "/transition", {
      state,
      expectedVersion: i + 2,
    });
  await api(
    "trainee",
    "POST",
    taskPath + "/transition",
    { state: "done", expectedVersion: 5 },
    403,
  );
  await api("senior", "POST", taskPath + "/transition", {
    state: "done",
    expectedVersion: 5,
  });
  const comment = await api("trainee", "POST", taskPath + "/comments", {
    body: "Ready",
  });
  await api(
    "ceo",
    "POST",
    "/tasks/" + other.id + "/comments",
    { body: "Reply", parentId: comment.id },
    404,
  );
  await api(
    "manager",
    "POST",
    root + "/members/" + accounts.trainee.id + "/remove",
    { expectedVersion: version++ },
  );
  await api("trainee", "GET", taskPath, undefined, 404);
  await api("manager", "POST", root + "/archive", { expectedVersion: version });
  await api(
    "manager",
    "PATCH",
    taskPath,
    { expectedVersion: 6, title: "Archived" },
    409,
  );
  const count = () => db.prepare("SELECT count(*) n FROM tasks").get().n;
  assert.equal(count(), 2);
  assert.throws(
    () => db.exec("UPDATE tasks SET number=number+100"),
    /Immutable project task number/,
  );
  assert.throws(
    () => db.exec("UPDATE users SET active=0 WHERE role='ceo'"),
    /Final active CEO/,
  );
  assert.throws(() =>
    transaction(db, () => {
      db.exec(
        "UPDATE tasks SET title='temporary'; INSERT INTO project_members(project_id,user_id) VALUES(9999,9999)",
      );
    }),
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM tasks WHERE title='temporary'").get().n,
    0,
  );
  verify(db);
  const backup = join(dir, "backup");
  snapshot(file, backup);
  const restored = restore(backup, join(dir, "restore")),
    recovered = await build({ file: restored, secret: token(), origin });
  try {
    const headers = await login(recovered, accounts.manager);
    const result = await recovered.inject({
      url: "/api/v1" + taskPath,
      headers,
    });
    assert.equal(result.json().state, "done");
    assert.equal(
      (
        await recovered.inject({
          url: "/api/v1" + taskPath + "/comments",
          headers,
        })
      ).json().items[0].body,
      "Ready",
    );
  } finally {
    await recovered.close();
  }
  await api("ceo", "POST", "/auth/logout");
  await api("ceo", "GET", "/auth/me", undefined, 401);
});

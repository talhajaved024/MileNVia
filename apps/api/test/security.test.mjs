import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, origin } from "./login.mjs";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { restore, snapshot } from "../recovery.mjs";

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "pm-security-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true),
    accounts = await seed(db);
  const app = await build({ file, secret: token(), origin }),
    url = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, file, app, url, accounts };
}

test("work under review cannot be reassigned to self-approve; review waiver and uploads are role-bound", async (t) => {
  const { app, url, accounts } = await setup(t);
  const headers = {};
  for (const role of ["ceo", "senior", "junior"])
    headers[role] = await login(app, accounts[role]);
  async function api(role, method, path, payload, status = 200) {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: headers[role],
      payload,
    });
    assert.equal(res.statusCode, status, path + " " + res.body);
    return res.json();
  }
  const p = await api("ceo", "POST", "/projects", { name: "Guard", key: "GD" }),
    project = "/projects/" + p.id;
  for (const [i, r] of ["senior", "junior"].entries())
    await api("ceo", "POST", project + "/members", {
      expectedVersion: i + 1,
      userId: accounts[r].id,
    });
  const own = await api("ceo", "POST", project + "/tasks", {
      title: "Senior's own work",
      assigneeId: accounts.senior.id,
      reviewerId: accounts.ceo.id,
    }),
    task = "/tasks/" + own.id;
  for (const [i, state] of ["todo", "active", "review"].entries())
    await api("senior", "POST", task + "/transition", {
      state,
      expectedVersion: i + 1,
    });
  // Handing the task to a junior and naming oneself reviewer would let the senior approve their own work.
  for (const change of [
    { assigneeId: accounts.junior.id, reviewerId: accounts.senior.id },
    { assigneeId: accounts.junior.id },
  ])
    assert.equal(
      (
        await api(
          "senior",
          "PATCH",
          task + "/plan",
          { expectedVersion: 4, ...change },
          409,
        )
      ).error.code,
      "TASK_IN_REVIEW",
    );
  await api(
    "senior",
    "POST",
    task + "/review",
    { decision: "approve", expectedVersion: 4 },
    403,
  );
  // Only the CEO or a manager may create work that skips review.
  await api(
    "senior",
    "POST",
    project + "/tasks",
    {
      title: "No review",
      assigneeId: accounts.senior.id,
      reviewRequired: false,
    },
    403,
  );
  // Attaching files is task work: a junior cannot attach to someone else's task.
  const form = new FormData();
  form.append("file", new Blob(["notes"], { type: "text/plain" }), "a.txt");
  const res = await fetch(url + "/api/v1" + task + "/attachments", {
    method: "POST",
    headers: headers.junior,
    body: form,
  });
  assert.equal(res.status, 403);
});

test("only failed sign-ins count against an account; backups have one lane", async (t) => {
  const { app, accounts } = await setup(t);
  for (let i = 0; i < 12; i++) await login(app, accounts.junior);
  const wrong = { ...accounts.senior, password: "wrong-password-1" };
  for (let i = 0; i < 5; i++) await login(app, wrong, 401);
  // The sixth attempt from this address is refused even with the right password.
  await login(app, accounts.senior, 429);
  const ceo = await login(app, accounts.ceo);
  const backup = (status) =>
    app
      .inject({ method: "POST", url: "/api/v1/admin/backups", headers: ceo })
      .then((r) => assert.equal(r.statusCode, status, r.body));
  await backup(202);
  await backup(429);
});

test("restore rejects a backup whose schema was altered, even with a matching checksum", async (t) => {
  const { dir, file } = await setup(t);
  const backup = join(dir, "backup");
  snapshot(file, backup);
  const planted = join(backup, "snapshot.sqlite"),
    evil = new DatabaseSync(planted);
  evil.exec(
    "CREATE TRIGGER grant_ceo AFTER INSERT ON sessions BEGIN UPDATE users SET role='ceo' WHERE id=NEW.user_id; END",
  );
  evil.close();
  writeFileSync(
    join(backup, "sha256"),
    createHash("sha256").update(readFileSync(planted)).digest("hex"),
  );
  assert.throws(() => restore(backup, join(dir, "restore")), /schema differs/);
});

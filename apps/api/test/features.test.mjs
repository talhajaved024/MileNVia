import test from "node:test";
import { contractResponse } from "./conformance.mjs";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { login, origin } from "./login.mjs";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { totp } from "../mfa.ts";
import { restore } from "../recovery.mjs";
test("planning, aggregates, administration, attachment, jobs, MFA and SSE over HTTP", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-feature-")),
    file = join(dir, "db.sqlite"),
    secret = token(),
    db = database(file, true),
    accounts = await seed(db);
  const app = await build({ file, secret, origin }),
    url = await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const headers = {};
  for (const [role, a] of Object.entries(accounts))
    headers[role] = await login(app, a);
  async function api(method, path, payload, status = 200, role = "ceo") {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: headers[role],
      payload,
    });
    assert.equal(res.statusCode, status, path + " " + res.body);
    return contractResponse(method, path, res);
  }
  const p = await api("POST", "/projects", { name: "Quality", key: "QA" }),
    project = "/projects/" + p.id;
  for (const [i, r] of ["senior", "junior", "trainee"].entries())
    await api("POST", project + "/members", {
      expectedVersion: i + 1,
      userId: accounts[r].id,
    });
  const a = await api("POST", project + "/tasks", {
      title: "Document release",
      assigneeId: accounts.junior.id,
      reviewerId: accounts.senior.id,
    }),
    task = "/tasks/" + a.id;
  const b = await api("POST", project + "/tasks", { title: "Ship package" }),
    other = "/tasks/" + b.id;
  const newSprint = () =>
    api("POST", project + "/sprints", {
      name: "Cycle",
      goal: "Ship",
      startsOn: "2026-12-01",
      endsOn: "2026-12-10",
    });
  const sprint = await newSprint(),
    later = await newSprint(),
    sp = project + "/sprints/" + sprint.id;
  const milestone = await api("POST", project + "/milestones", {
    title: "Release",
    dueDate: "2026-12-12",
  });
  const label = await api("POST", project + "/labels", {
    name: "Ops",
    color: "#778899",
  });
  let version = 1;
  await api("PATCH", task + "/plan", {
    expectedVersion: version++,
    sprintId: sprint.id,
    milestoneId: milestone.id,
    estimateMinutes: 30,
    dueDate: "2026-12-07",
  });
  await api("POST", task + "/labels", {
    expectedVersion: version++,
    labelId: label.id,
  });
  await api("POST", task + "/dependencies", {
    expectedVersion: version++,
    dependsOnId: b.id,
  });
  assert.equal((await api("GET", task + "/dependencies")).items[0].id, b.id);
  await api(
    "POST",
    other + "/dependencies",
    { expectedVersion: 1, dependsOnId: a.id },
    409,
  );
  await api("PATCH", other + "/plan", { expectedVersion: 1, parentId: a.id });
  await api(
    "PATCH",
    task + "/plan",
    { expectedVersion: version, parentId: b.id },
    409,
  );
  await api("POST", sp + "/start", { expectedVersion: 1 });
  await api(
    "POST",
    project + "/sprints/" + later.id + "/start",
    { expectedVersion: 1 },
    409,
  );
  assert.equal((await api("GET", sp + "/burndown")).baselineMinutes, 30);
  const flow = await api("GET", project + "/workflow");
  db.prepare("UPDATE users SET name=? WHERE public_id=?").run(
    "Sam Rivera",
    accounts.senior.id,
  );
  await api(
    "POST",
    task + "/move",
    {
      expectedVersion: version++,
      columnId: flow.columns.find((c) => c.category === "todo").id,
    },
    200,
    "senior",
  );
  await api("POST", sp + "/close", { expectedVersion: 2, carryTo: later.id });
  assert.equal((await api("GET", task)).sprintId, later.id);
  version++;
  await api("POST", task + "/watch", { watching: true }, 200, "junior");
  const check = await api("POST", task + "/checklist", { text: "Proofread" });
  assert.equal(
    (
      await api("PATCH", task + "/checklist/" + check.id, {
        expectedVersion: 1,
        checked: true,
      })
    ).checked,
    true,
  );
  const endedAt = Date.now() - 1000,
    interval = { startedAt: endedAt - 600000, endedAt };
  await api("POST", task + "/time", interval, 200, "junior");
  await api("POST", task + "/time", interval, 409, "junior");
  assert.equal(
    (await api("GET", project + "/reports/metrics", undefined, 200, "junior"))
      .timeMinutes,
    10,
  );
  assert.equal((await api("GET", "/search?q=Document")).items[0].id, a.id);
  assert.equal(
    (await api("GET", "/dashboard", undefined, 200, "junior")).assigned,
    1,
  );
  const prefs = await api("GET", "/me/preferences");
  await api("PATCH", "/me/preferences", {
    expectedVersion: prefs.version,
    theme: "dark",
    density: "compact",
    timezone: "Asia/Karachi",
  });
  const notices = await api("GET", "/notifications", undefined, 200, "junior");
  const moved = notices.items.find(
    (n) => n.taskId === a.id && n.type === "move",
  );
  assert.equal(moved?.actorName, "Sam Rivera");
  await api(
    "POST",
    "/notifications/" + notices.items[0].id + "/read",
    undefined,
    200,
    "junior",
  );
  const stream = new AbortController();
  const events = await fetch(url + "/api/v1/events", {
    headers: headers.junior,
    signal: stream.signal,
  });
  const reader = events.body.getReader();
  assert.match(
    new TextDecoder().decode((await reader.read()).value),
    /event: resync/,
  );
  stream.abort();
  async function upload(name, data, expected, role = "junior") {
    const form = new FormData();
    form.append("file", new Blob([data], { type: "text/plain" }), name);
    const res = await fetch(url + "/api/v1" + task + "/attachments", {
      method: "POST",
      headers: headers[role],
      body: form,
    });
    const body = await res.json();
    assert.equal(res.status, expected, JSON.stringify(body));
    return body;
  }
  const attachment = await upload("notes.txt", "Verified notes", 200);
  await upload("notes.txt", Buffer.from([0, 0, 1]), 400);
  await upload("notes.txt", "Restricted", 404, "trainee");
  const download = task + "/attachments/" + attachment.id;
  const contents = await fetch(url + "/api/v1" + download, {
    headers: headers.junior,
  });
  assert.equal(await contents.text(), "Verified notes");
  await api("GET", download, undefined, 404, "trainee");
  async function finished(id) {
    for (let i = 0; i < 100; i++) {
      const j = await api("GET", "/jobs/" + id);
      if (j.state === "done") return;
      assert.notEqual(j.state, "failed");
      await delay(50);
    }
    assert.fail("Job timed out");
  }
  const exp = await api("POST", project + "/exports", undefined, 202);
  await finished(exp.id);
  const csv = await fetch(url + "/api/v1/jobs/" + exp.id + "/result", {
    headers: headers.ceo,
  });
  assert.match(await csv.text(), /Document release/);
  const backup = await api("POST", "/admin/backups", undefined, 202);
  await finished(backup.id);
  const backupDir = join(dir, "backups", backup.id),
    restoredDir = join(dir, "isolated");
  const recoveryStart = performance.now();
  const restored = restore(backupDir, restoredDir),
    recovered = await build({ file: restored, secret, origin });
  try {
    const h = await login(recovered, accounts.junior);
    const res = await recovered.inject({
      url: "/api/v1" + download,
      headers: h,
    });
    assert.equal(res.body, "Verified notes");
  } finally {
    await recovered.close();
  }
  t.diagnostic(
    "Isolated restore through authorized attachment retrieval: " +
      Math.round(performance.now() - recoveryStart) +
      " ms",
  );
  const manifest = JSON.parse(readFileSync(join(backupDir, "objects.json")));
  appendFileSync(join(backupDir, "uploads", manifest[0].object_key), "corrupt");
  assert.throws(() => restore(backupDir, join(dir, "tampered")), /checksum/);
  assert.equal(existsSync(join(dir, "tampered", "restored.sqlite")), false);
  const invite = await api("POST", "/users/invite", {
    email: "new@example.invalid",
    name: "New member",
    role: "team_lead",
    specialty: "database_administration",
  });
  const pre = await app.inject("/api/v1/auth/csrf");
  const redeem = {
    method: "POST",
    url: "/api/v1/auth/redeem",
    headers: {
      origin,
      cookie: "pm_pre=" + pre.cookies[0].value,
      "x-csrf-token": pre.json().csrfToken,
    },
    payload: { token: invite.token, password: token() },
  };
  assert.equal((await app.inject(redeem)).statusCode, 200);
  assert.equal((await app.inject(redeem)).statusCode, 400);
  const user = await login(app, {
    email: "new@example.invalid",
    password: redeem.payload.password,
  });
  assert.equal(
    (await app.inject({ url: "/api/v1/auth/me", headers: user })).json()
      .specialty,
    "database_administration",
  );
  await api("POST", "/users/" + invite.id + "/role", {
    expectedVersion: 2,
    role: "trainee",
  });
  assert.equal(
    (await app.inject({ url: "/api/v1/auth/me", headers: user })).statusCode,
    401,
  );
  await api(
    "POST",
    "/users/" + accounts.ceo.id + "/deactivate",
    { expectedVersion: 1 },
    409,
  );
  await api("GET", "/admin/audit", undefined, 403, "senior");
  const enrollment = await api("POST", "/auth/mfa/enroll", {
    password: accounts.ceo.password,
  });
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = Array.from(enrollment.secret, (c) =>
    alphabet.indexOf(c).toString(2).padStart(5, "0"),
  ).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((s) => parseInt(s, 2)));
  const step = Math.floor(Date.now() / 30000);
  // A code from the period that just ended (read late, or a phone clock slightly behind) still enrols.
  await api("POST", "/auth/mfa/confirm", { otp: totp(key, step - 3) }, 403);
  const { codes } = await api("POST", "/auth/mfa/confirm", {
    otp: totp(key, step - 1),
  });
  const rc = codes[0];
  await api("GET", "/auth/me", undefined, 401);
  const mfa = async (otp) =>
    app.inject({
      ...redeem,
      url: "/api/v1/auth/login",
      payload: {
        email: accounts.ceo.email,
        password: accounts.ceo.password,
        otp,
      },
    });
  assert.equal((await mfa(undefined)).statusCode, 401);
  const code = totp(key, step + 1);
  // A wrong code after a correct password names the factor, not the password.
  assert.equal((await mfa("000000")).json().error.code, "INVALID_FACTOR");
  assert.equal((await mfa(code)).statusCode, 200);
  assert.equal((await mfa(code)).statusCode, 401);
  assert.equal((await mfa(rc)).statusCode, 200);
  assert.equal((await mfa(rc)).statusCode, 401);
  for (let i = 0; i < 10; i++) await mfa("invalid");
  assert.equal((await mfa("invalid")).statusCode, 429);
});

import { mkdtempSync, rmSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, cpus, totalmem, platform } from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { monitorEventLoopDelay, createHistogram } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";
import { database, transaction } from "../apps/api/database.ts";
import { token, passwordHash } from "../apps/api/security.ts";
import { build } from "../apps/api/server.mjs";
import { seal, totp } from "../apps/api/mfa.ts";
import { verify } from "../apps/api/recovery.mjs";
const dir = mkdtempSync(join(tmpdir(), "pm-load-")),
  file = join(dir, "load.sqlite"),
  db = database(file, true);
const secret = token(),
  origin = "https://pm-benchmark.example.invalid",
  password = token(),
  credential = await passwordHash(password);
const data = [];
const mixed = process.env.BENCH_ROLE_MIX === "mixed";
const actorRole = (i) =>
  mixed
    ? i === 5
      ? "ceo"
      : ["manager", "senior", "junior", "trainee", "team_lead"][(i - 1) % 5]
    : "manager";
transaction(db, () => {
  const insertUser = db.prepare(
    "INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES(?,?,?,?,?,?)",
  );
  const project = db.prepare(
    "INSERT INTO projects(public_id,key,name,owner_id,next_number,updated_at) VALUES(?,?,?,?,1001,?)",
  );
  const member = db.prepare(
    "INSERT INTO project_members(project_id,user_id) VALUES(?,?)",
  );
  const task = db.prepare(
    "INSERT INTO tasks(public_id,project_id,number,title,reporter_id,assignee_id,updated_at) VALUES(?,?,?,?,?,?,?)",
  );
  const comment = db.prepare(
    "INSERT INTO comments(public_id,task_id,author_id,body,created_at) VALUES(?,?,?,?,?)",
  );
  for (let i = 1; i <= 100; i++) {
    const role = actorRole(i);
    insertUser.run(
      randomUUID(),
      "bench" + i + "@dev.invalid",
      role + " " + i,
      role,
      credential,
      Date.now(),
    );
  }
  for (let i = 1; i <= 100; i++) {
    const email = "bench" + i + "@dev.invalid",
      pid = randomUUID();
    const owner = mixed ? 1 + 5 * Math.floor((i - 1) / 5) : i;
    const members = mixed
      ? Array.from({ length: 5 }, (_, n) => owner + n)
      : [i];
    project.run(pid, "P" + i, "Project " + i, owner, Date.now());
    for (const memberId of members) member.run(i, memberId);
    const leadId = members.find((id) => actorRole(id) === "team_lead");
    if (leadId)
      db.prepare("UPDATE projects SET team_lead_id=? WHERE id=?").run(
        leadId,
        i,
      );
    const factor =
      actorRole(i) === "ceo" ? Buffer.from(token(), "base64url") : null;
    if (factor)
      db.prepare("INSERT INTO mfa_credentials(user_id,secret) VALUES(?,?)").run(
        i,
        seal(factor, secret),
      );
    for (let n = 1; n <= 1000; n++) {
      const id = randomUUID(),
        row = task.run(
          id,
          i,
          n,
          "Task " + n,
          owner,
          n === 1 ? i : members[(n - 1) % members.length],
          Date.now(),
        );
      if (n === 1)
        data.push({ email, pid, id, role: actorRole(i), factor, version: 1 });
      for (let c = 0; c < 3; c++)
        comment.run(
          randomUUID(),
          row.lastInsertRowid,
          i,
          "Review note " + c,
          Date.now(),
        );
    }
  }
});
db.exec("ANALYZE");
const app = await build({ file, secret, origin, production: true }),
  url = (await app.listen({ host: "127.0.0.1", port: 0 })) + "/api/v1";
const users = data.slice(0, 50),
  loginTimes = createHistogram();
let loginRateLimits = 0;
const pct = (h) =>
  Object.fromEntries(
    [50, 95, 99].map((p) => ["p" + p, h.percentile(p) / 1000]),
  );
try {
  const loginBody = (u) =>
    JSON.stringify({
      email: u.email,
      password,
      ...(u.factor
        ? { otp: totp(u.factor, Math.floor(Date.now() / 30000)) }
        : {}),
    });
  for (const u of users) {
    const start = performance.now(),
      pre = await fetch(url + "/auth/csrf"),
      csrf = (await pre.json()).csrfToken;
    const res = await fetch(url + "/auth/login", {
      method: "POST",
      headers: {
        origin,
        "x-csrf-token": csrf,
        cookie: pre.headers.getSetCookie()[0].split(";")[0],
        "content-type": "application/json",
      },
      body: loginBody(u),
    });
    if (res.status === 429) {
      loginRateLimits++;
      await res.text();
      await wait(61000);
      const retry = await fetch(url + "/auth/login", {
        method: "POST",
        headers: {
          origin,
          "x-csrf-token": csrf,
          cookie: pre.headers.getSetCookie()[0].split(";")[0],
          "content-type": "application/json",
        },
        body: loginBody(u),
      });
      if (!retry.ok) throw Error("login failed");
      u.headers = {
        origin,
        cookie: retry.headers.getSetCookie()[0].split(";")[0],
        "x-csrf-token": (await retry.json()).csrfToken,
        "content-type": "application/json",
      };
      continue;
    }
    if (!res.ok) throw Error("login " + res.status);
    u.headers = {
      origin,
      cookie: res.headers.getSetCookie()[0].split(";")[0],
      "x-csrf-token": (await res.json()).csrfToken,
      "content-type": "application/json",
    };
    loginTimes.record(
      Math.max(1, Math.round((performance.now() - start) * 1000)),
    );
  }
  const delay = monitorEventLoopDelay({ resolution: 10 }),
    reads = createHistogram(),
    writes = createHistogram(),
    errors = {};
  const reportTimes = createHistogram(),
    fileTimes = createHistogram(),
    dashboardTimes = createHistogram();
  for (let i = 0; i < 50; i++) {
    const u = users[i];
    async function sample(path, options, h) {
      const start = performance.now(),
        r = await fetch(url + path, options);
      await r.arrayBuffer();
      if (!r.ok) throw Error(path + " " + r.status);
      h.record(Math.max(1, Math.round((performance.now() - start) * 1000)));
    }
    await sample(
      "/projects/" + u.pid + "/reports/metrics",
      { headers: u.headers },
      reportTimes,
    );
    await sample("/dashboard", { headers: u.headers }, dashboardTimes);
    const form = new FormData();
    form.append(
      "file",
      new Blob(["Review notes. ".repeat(1024)], { type: "text/plain" }),
      "review.txt",
    );
    const headers = { ...u.headers };
    delete headers["content-type"];
    await sample(
      "/tasks/" + u.id + "/attachments",
      { method: "POST", headers, body: form },
      fileTimes,
    );
  }
  const duration = Number(process.env.BENCH_SECONDS ?? 900),
    warm = 5000,
    start = performance.now() + warm,
    end = start + duration * 1000;
  delay.enable();
  await Promise.all(
    users.map(async (u, index) => {
      let n = index;
      while (performance.now() < end) {
        const write = n++ % 5 === 0,
          begin = performance.now();
        const path = write
          ? "/tasks/" + u.id
          : n % 2
            ? "/projects/" + u.pid + "/tasks"
            : "/me/work";
        const res = await fetch(
          url + path,
          write
            ? {
                method: "PATCH",
                headers: u.headers,
                body: JSON.stringify({
                  expectedVersion: u.version,
                  title: "Cycle " + n,
                }),
              }
            : { headers: u.headers },
        );
        const body = await res.json();
        if (!res.ok) errors[res.status] = (errors[res.status] ?? 0) + 1;
        else if (write) u.version = body.version;
        if (begin >= start)
          (write ? writes : reads).record(
            Math.max(1, Math.round((performance.now() - begin) * 1000)),
          );
        await wait(100);
      }
    }),
  );
  delay.disable();
  verify(db);
  const plans = {
    board: [
      "SELECT task_id FROM task_positions WHERE project_id=? AND status_id=? ORDER BY rank,task_id LIMIT 25",
      1,
      1,
    ],
    assigned: [
      "SELECT id FROM tasks WHERE assignee_id=? AND id>? ORDER BY id LIMIT 25",
      1,
      0,
    ],
    comments: [
      "SELECT id FROM comments WHERE task_id=? AND id>? ORDER BY id LIMIT 25",
      1,
      0,
    ],
    search: [
      "SELECT t.id FROM task_search f JOIN tasks t ON t.id=f.rowid WHERE task_search MATCH ? AND t.project_id=? AND t.archived_at IS NULL LIMIT 25",
      "Task",
      1,
    ],
  };
  const queryPlans = Object.fromEntries(
    Object.entries(plans).map(([name, [q, ...args]]) => [
      name,
      db
        .prepare("EXPLAIN QUERY PLAN " + q)
        .all(...args)
        .map((r) => r.detail),
    ]),
  );
  console.log(
    JSON.stringify(
      {
        queryPlans,
        sessionRoles: Object.fromEntries(
          [...new Set(users.map((u) => u.role))].map((role) => [
            role,
            users.filter((u) => u.role === role).length,
          ]),
        ),
        contractHash: createHash("sha256")
          .update(
            readFileSync(
              new URL("../packages/contracts/openapi.yaml", import.meta.url),
            ),
          )
          .digest("hex"),
        migrations: db
          .prepare("SELECT version FROM schema_migrations ORDER BY version")
          .all()
          .map((r) => r.version),
        databaseMiB: Math.round(statSync(file).size / 2 ** 20),
        runtime: process.version,
        sqlite: db.prepare("SELECT sqlite_version() v").get().v,
        platform: platform(),
        cpu: cpus()[0].model,
        logicalCpus: cpus().length,
        ramGiB: Math.round(totalmem() / 2 ** 30),
        accounts: 100,
        projects: 100,
        tasks: 100000,
        comments: 300000,
        sessions: 50,
        durationSeconds: duration,
        warmupSeconds: 5,
        thinkMs: 100,
        readCount: reads.count,
        writeCount: writes.count,
        readMs: pct(reads),
        writeMs: pct(writes),
        loginMs: pct(loginTimes),
        loginRateLimits,
        reportMs: pct(reportTimes),
        uploadMs: pct(fileTimes),
        dashboardMs: pct(dashboardTimes),
        errors,
        eventLoopP99Ms: delay.percentile(99) / 1e6,
        worker: app.workerMetrics(),
        rssMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
        integrity: "ok",
        queryPlan: db
          .prepare(
            "EXPLAIN QUERY PLAN SELECT id FROM tasks WHERE project_id=? AND id>? ORDER BY id LIMIT 25",
          )
          .all(1, 0),
      },
      null,
      2,
    ),
  );
  if (Object.keys(errors).length) process.exitCode = 1;
} finally {
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
}

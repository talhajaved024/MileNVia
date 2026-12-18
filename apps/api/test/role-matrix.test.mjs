import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { domain } from "../domain.mjs";
import { hash, token } from "../security.ts";
import { seal, unseal, totp } from "../mfa.ts";

test("six standard software roles exercise each authenticated software operation at its domain policy boundary", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-matrix-")),
    db = database(join(dir, "test.sqlite"), true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.function("pm_today", (_zone) => new Date().toISOString().slice(0, 10));
  const accounts = await seed(db),
    roles = Object.keys(accounts).filter(
      (r) => !r.startsWith("marketing_") && r !== "bug_reporter",
    ),
    sessions = {},
    secret = token(),
    execute = domain(db, secret);
  for (const role of roles) {
    sessions[role] = hash(token());
    db.prepare(
      "INSERT INTO sessions SELECT ?,id,?,? FROM users WHERE public_id=?",
    ).run(
      sessions[role],
      Date.now() + 1800000,
      Date.now() + 43200000,
      accounts[role].id,
    );
  }
  function act(role, op, params = {}, body = {}, extra = {}) {
    return execute(op, {
      session: sessions[role],
      requestId: randomUUID(),
      params,
      body,
      ...extra,
    });
  }
  const project = act(
    "manager",
    "createProject",
    {},
    { key: "POL", name: "Policy project" },
  ).id;
  const P = { project };
  assert.equal(act("ceo", "project", P).ownerId, accounts.manager.id);
  assert.deepEqual(
    act("ceo", "members", P).items.map((member) => member.id),
    [accounts.manager.id],
  );
  for (const role of ["manager", "ceo"]) {
    assert.deepEqual(
      act(role, "memberCandidates", P).items.map((candidate) => candidate.id),
      [
        accounts.senior.id,
        accounts.junior.id,
        accounts.trainee.id,
        accounts.bug_reporter.id,
      ],
    );
    assert.deepEqual(
      act(role, "memberCandidates", P, {}, { query: { q: "ceo" } }).items,
      [],
    );
  }
  // A separate manager owns another project. A staff badge may reveal only the assignment count.
  const managerB = randomUUID();
  db.prepare(
    "INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES(?,'managerb@dev.invalid','Second manager','manager','unused',0)",
  ).run(managerB);
  const other = act(
    "ceo",
    "createProject",
    {},
    { key: "EXT", name: "Private project", ownerId: managerB },
  );
  act(
    "ceo",
    "addMember",
    { project: other.id },
    { expectedVersion: 1, userId: accounts.senior.id },
  );
  act(
    "ceo",
    "changeSpecialty",
    { user: accounts.senior.id },
    { expectedVersion: 1, specialty: "backend" },
  );
  assert.throws(
    () => act("manager", "project", { project: other.id }),
    (e) => e.status === 404,
  );
  const candidates = act(
    "manager",
    "memberCandidates",
    P,
    {},
    { query: { purpose: "lead" } },
  ).items;
  assert.deepEqual(
    candidates.map((x) => x.id),
    [accounts.team_lead.id],
  );
  let pv = 1;
  act("manager", "editProject", P, {
    expectedVersion: pv++,
    teamLeadId: accounts.team_lead.id,
  });
  const seniorCandidate = act(
    "team_lead",
    "memberCandidates",
    P,
    {},
    { query: { q: "senior" } },
  ).items[0];
  assert.deepEqual(seniorCandidate, {
    id: accounts.senior.id,
    name: "senior",
    role: "senior",
    specialty: "backend",
    activeProjectCount: 1,
  });
  assert.throws(
    () =>
      act("team_lead", "addMember", P, {
        expectedVersion: pv,
        userId: accounts.senior.id,
      }),
    (e) => e.code === "STAFFING_APPROVAL_REQUIRED",
  );
  assert.throws(
    () => act("team_lead", "project", { project: other.id }),
    (e) => e.status === 404,
  );
  assert.throws(
    () =>
      act(
        "team_lead",
        "memberCandidates",
        P,
        {},
        { query: { purpose: "lead" } },
      ),
    (e) => e.status === 403,
  );
  assert.throws(
    () =>
      act(
        "manager",
        "removeMember",
        { ...P, user: accounts.team_lead.id },
        { expectedVersion: pv },
      ),
    (e) => e.code === "MEMBER_IN_USE",
  );
  db.exec("SAVEPOINT replace_lead");
  act("manager", "editProject", P, { expectedVersion: pv, teamLeadId: null });
  assert.throws(
    () => act("team_lead", "project", P),
    (e) => e.status === 404,
  );
  db.exec("ROLLBACK TO replace_lead; RELEASE replace_lead");
  for (const role of roles.filter((r) => r !== "manager" && r !== "team_lead"))
    act(role === "junior" ? "team_lead" : "manager", "addMember", P, {
      expectedVersion: pv++,
      userId: accounts[role].id,
    });
  const spare = randomUUID();
  db.prepare(
    "INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES(?,'spare@dev.invalid','Spare','junior','unused',0)",
  ).run(spare);
  act("manager", "addMember", P, { expectedVersion: pv++, userId: spare });
  const tasks = {};
  for (const role of roles)
    tasks[role] = act(role === "ceo" ? "manager" : "ceo", "createTask", P, {
      title: "Assigned " + role,
      assigneeId: accounts[role].id,
    }).id;
  const review = act("ceo", "createTask", P, {
    title: "Review",
    assigneeId: accounts.trainee.id,
    reviewerId: accounts.senior.id,
  }).id;
  for (const [i, state] of ["todo", "active", "review"].entries())
    act(
      "ceo",
      "transition",
      { task: review },
      { expectedVersion: i + 1, state },
    );
  const sprintBody = {
    name: "Sprint",
    goal: "Ship",
    startsOn: "2026-12-01",
    endsOn: "2026-12-10",
  };
  const sprint = act("manager", "createSprint", P, sprintBody).id,
    S = { ...P, sprint };
  const label = act("manager", "createLabel", P, {
    name: "Fixture",
    color: "#ffffff",
  }).id;
  const flow = act("manager", "workflow", P),
    todo = flow.columns.find((c) => c.category === "todo").id;
  const spec = JSON.parse(
    readFileSync(
      new URL("../../../packages/contracts/openapi.yaml", import.meta.url),
    ),
  );
  const required = Object.entries(spec.paths)
    .filter(([path]) => !path.startsWith("/marketing/"))
    .map(([, methods]) => methods)
    .flatMap((path) =>
      Object.values(path)
        .filter((op) => op.security.length)
        .map((op) => op.operationId),
    )
    .sort();
  let total = 0;
  for (const role of roles) {
    const visited = new Set(),
      manage = ["manager", "ceo"].includes(role),
      delivery = manage || role === "team_lead",
      plan = delivery || role === "senior",
      staff = role !== "trainee",
      chief = role === "ceo";
    const T = { task: tasks[role] },
      v = { expectedVersion: 1 };
    function check(
      op,
      permitted,
      params = {},
      body = {},
      extra = {},
      prepare = () => {},
    ) {
      assert.ok(!visited.has(op), "Duplicate " + op);
      visited.add(op);
      db.exec("SAVEPOINT role_case");
      try {
        prepare();
        if (permitted) {
          try {
            assert.ok(act(role, op, params, body, extra) !== undefined);
          } catch (e) {
            throw Error(role + " " + op + " expected success", { cause: e });
          }
        } else
          assert.throws(
            () => act(role, op, params, body, extra),
            (e) => e.status === 403 && e.code === "FORBIDDEN",
            role + " " + op,
          );
      } finally {
        db.exec("ROLLBACK TO role_case; RELEASE role_case");
      }
      total++;
    }
    for (const op of [
      "bugProjects",
      "myBugReports",
      "reportBug",
      "bugComments",
      "commentOnBug",
      "reopenBug",
    ])
      check(op, false, P);
    for (const op of [
      "me",
      "lookups",
      "preferences",
      "dashboard",
      "projects",
      "myWork",
      "softwareAnalytics",
      "reviewQueue",
      "activity",
      "notifications",
      "mfaStatus",
      "logout",
    ])
      check(op, true);
    check("events", true, {}, {}, { after: 0 });
    check("search", true, {}, {}, { query: { q: "Assigned" } });
    check(
      "updatePreferences",
      true,
      {},
      { ...v, theme: "dark", density: "compact", timezone: "UTC" },
    );
    const self = db
      .prepare("SELECT id,password_hash FROM users WHERE public_id=?")
      .get(accounts[role].id);
    const factorContext = { verifiedHash: self.password_hash },
      confirmation = {};
    check(
      "changePassword",
      true,
      {},
      {},
      { ...factorContext, passwordHash: self.password_hash },
    );
    check("enrollFactor", true, {}, {}, factorContext);
    check("confirmFactor", true, {}, confirmation, {}, () => {
      act(role, "enrollFactor", {}, {}, factorContext);
      const { secret: sealed } = db
        .prepare("SELECT secret FROM pending_mfa WHERE user_id=?")
        .get(self.id);
      confirmation.otp = totp(
        unseal(sealed, secret),
        Math.floor(Date.now() / 30000),
      );
    });
    const resetProof = {};
    const prepareFactor = () => {
      const key = randomBytes(20);
      db.prepare("INSERT INTO mfa_credentials VALUES(?,?,-1)").run(
        self.id,
        seal(key, secret),
      );
      resetProof.otp = totp(key, Math.floor(Date.now() / 30000));
    };
    check("resetFactor", true, {}, resetProof, factorContext, prepareFactor);
    check("disableFactor", true, {}, resetProof, factorContext, prepareFactor);
    const notification = db
      .prepare(
        "SELECT public_id FROM notifications WHERE recipient_id=? ORDER BY id LIMIT 1",
      )
      .get(self.id);
    check("readNotification", true, { notification: notification.public_id });
    for (const op of [
      "users",
      "audit",
      "storage",
      "companyDashboard",
      "backup",
    ])
      check(op, chief);
    check(
      "invite",
      chief,
      {},
      { email: "invite@dev.invalid", name: "Invite", role: "junior" },
    );
    check("resendInvite", chief, { user: spare }, v, {}, () => {
      db.prepare(
        "UPDATE users SET active=0,password_hash='invited' WHERE public_id=?",
      ).run(spare);
    });
    check("activate", chief, { user: spare }, v, {}, () => {
      db.prepare("UPDATE users SET active=0 WHERE public_id=?").run(spare);
    });
    for (const op of ["resetToken", "deactivate", "changeRole"])
      check(op, chief, { user: spare }, { ...v, role: "senior" });
    check("resetUserFactor", chief, { user: spare }, v, factorContext, () => {
      db.prepare(
        "INSERT INTO mfa_credentials SELECT id,'sealed',-1 FROM users WHERE public_id=?",
      ).run(spare);
    });
    check(
      "changeSpecialty",
      chief,
      { user: spare },
      { ...v, specialty: "frontend" },
    );
    check("createProject", manage, {}, { key: "NEW", name: "New project" });
    for (const op of [
      "project",
      "tasks",
      "workflow",
      "report",
      "metrics",
      "capacity",
      "exportCsv",
    ])
      check(op, true, P);
    for (const op of ["sprints", "milestones", "labels", "members"])
      check(op, staff, P);
    check("burndown", true, S);
    check("memberCandidates", delivery, P);
    check("editProject", manage, P, { expectedVersion: pv, name: "Updated" });
    check("archiveProject", manage, P, { expectedVersion: pv });
    check("configureFlow", manage, P, {
      expectedVersion: pv,
      columns: flow.columns,
      transitions: flow.transitions,
    });
    check("addMember", delivery, P, { expectedVersion: pv, userId: spare });
    check(
      "removeMember",
      manage,
      { ...P, user: spare },
      { expectedVersion: pv },
    );
    check("createSprint", delivery, P, sprintBody);
    check("startSprint", delivery, S, v);
    check("closeSprint", delivery, S, { expectedVersion: 2 }, {}, () =>
      act("ceo", "startSprint", S, v),
    );
    check("createLabel", delivery, P, { name: "Priority", color: "#000000" });
    check("createMilestone", delivery, P, {
      title: "Ship",
      dueDate: "2026-12-10",
    });
    check("createTask", staff, P, { title: "Draft" });
    for (const op of [
      "task",
      "subtasks",
      "comments",
      "checklist",
      "dependencies",
      "timeEntries",
      "taskLabels",
      "attachments",
      "history",
      "watchState",
    ])
      check(op, true, T);
    check("editTask", true, T, { ...v, title: "Updated title" });
    check("transition", true, T, { ...v, state: "todo" });
    check("bulkTransition", true, P, {
      items: [{ id: T.task, ...v }],
      state: "todo",
    });
    check("move", true, T, { ...v, columnId: todo });
    check(
      "reviewTask",
      plan,
      { task: review },
      { expectedVersion: 4, decision: "approve" },
    );
    check("planTask", plan, T, { ...v, sprintId: sprint });
    check("archiveTask", delivery, T, v);
    check("tagTask", plan, T, { ...v, labelId: label });
    check("addDependency", plan, T, { ...v, dependsOnId: review });
    check("comment", true, T, { body: "Comment" });
    check("watch", true, T, { watching: true });
    check("addChecklistItem", true, T, { text: "Item" });
    const item = act(role, "addChecklistItem", T, { text: "Complete this" }).id;
    check("checkItem", true, { ...T, item }, { ...v, checked: true });
    check("startTimer", true, T);
    check("stopTimer", true, T, {}, {}, () => act(role, "startTimer", T));
    check("logTime", true, T, {
      startedAt: Date.now() - 120000,
      endedAt: Date.now() - 60000,
    });
    const file = {
      key: randomUUID(),
      digest: hash("x"),
      name: "test.txt",
      size: 1,
    };
    check("upload", true, T, {}, { file });
    const attachment = act(role, "upload", T, {}, { file }).id;
    check("download", true, { ...T, attachment });
    const job = act(role, "exportCsv", P).id;
    check("job", true, { job });
    check("jobResult", true, { job }, {}, {}, () =>
      db.prepare("UPDATE jobs SET state='done' WHERE public_id=?").run(job),
    );
    assert.deepEqual(
      [...visited].sort(),
      required,
      role + " contract operation coverage",
    );
  }
  t.diagnostic(
    total +
      " role/operation decisions across " +
      required.length +
      " authenticated operations",
  );
});

import { lookups } from "./lookups.mjs";
import { readFileSync } from "node:fs";
const contract = JSON.parse(
  readFileSync(
    new URL("../../packages/contracts/openapi.yaml", import.meta.url),
  ),
);
const writeOperations = new Set(
  Object.values(contract.paths).flatMap((methods) =>
    Object.entries(methods)
      .filter(([m]) => m !== "get")
      .map(([, op]) => op.operationId),
  ),
);
import { mayManage, mayWork, mayAssign, mayReview } from "./policy.ts";
import { moveTask, readFlow, configureFlow } from "./workflow.mjs";
import { bugDestinations } from "./bug-workflow.mjs";
import { bugWorkspace } from "./bugs.mjs";
import { extras } from "./resources.mjs";
import { admin } from "./admin.mjs";
import { taskAnalytics } from "./analytics.mjs";
import { marketing, isMarketingRole } from "./marketing.mjs";
import { planning } from "./planning.mjs";
import { verifyFactor, seal, unseal, totp, base32 } from "./mfa.ts";
import { randomUUID, randomBytes } from "node:crypto";
import { transaction } from "./database.ts";
import { fail, hash, mac, equal, token } from "./security.ts";

export function domain(db, secret) {
  const statements = new Map();
  // Ephemeral presence for this installation's single API worker. Never persist activity history.
  const onlineUntil = new Map();
  let nextPresenceCleanup = 0;
  function sql(query) {
    if (!statements.has(query)) statements.set(query, db.prepare(query));
    return statements.get(query);
  }
  function execute(op, ctx = {}) {
    const { body = {}, params = {}, query = {}, session, key, requestId } = ctx;
    const now = Date.now();
    if (op === "ready") return { ok: sql("SELECT 1 AS n").get().n === 1 };
    if (op === "redeem")
      return transaction(db, () => {
        const v = sql(
          "SELECT user_id,purpose FROM auth_tokens WHERE token_hash=? AND consumed_at IS NULL AND expires_at>?",
        ).get(ctx.digest, now);
        if (!v) fail(400, "INVALID_TOKEN");
        sql(
          "UPDATE users SET password_hash=?,active=1,version=version+1,updated_at=? WHERE id=?",
        ).run(ctx.passwordHash, now, v.user_id);
        sql("DELETE FROM sessions WHERE user_id=?").run(v.user_id);
        sql(
          "UPDATE auth_tokens SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL",
        ).run(now, v.user_id);
        sql(
          "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) SELECT id,?,public_id,?,? FROM users WHERE id=?",
        ).run(v.purpose, requestId, now, v.user_id);
        return { ok: true };
      });
    if (op === "forgotPassword")
      return transaction(db, () => {
        // Only active accounts: invitees use their invitation, deactivated people cannot sign in.
        const u = sql(
          "SELECT id,public_id,email FROM users WHERE active=1 AND email=?",
        ).get(ctx.email);
        if (!u) return null;
        const raw = token();
        sql("DELETE FROM auth_tokens WHERE user_id=? AND purpose='reset'").run(
          u.id,
        );
        sql("INSERT INTO auth_tokens VALUES(?,?,'reset',?,NULL)").run(
          hash(raw),
          u.id,
          now + 3600000,
        );
        sql(
          "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) VALUES(?,'forgotPassword',?,?,?)",
        ).run(u.id, u.public_id, requestId, now);
        return { email: u.email, token: raw };
      });
    if (op === "credentials")
      return sql(
        "SELECT public_id,password_hash FROM users WHERE active=1 AND email=?",
      ).get(ctx.email);
    if (op === "issue")
      return transaction(db, () => {
        const user = sql(
          "SELECT id FROM users WHERE active=1 AND public_id=? AND password_hash=?",
        ).get(ctx.user, ctx.verifiedHash);
        if (!user) fail(401, "UNAUTHENTICATED");
        verifyFactor(db, user.id, secret, ctx.otp, false, now);
        sql(
          "INSERT INTO replaced_sessions(token_hash,expires_at) SELECT token_hash,absolute_until FROM sessions WHERE user_id=? AND idle_until>? AND absolute_until>?",
        ).run(user.id, now, now);
        sql("DELETE FROM sessions WHERE user_id=?").run(user.id);
        sql("INSERT INTO sessions VALUES(?,?,?,?)").run(
          session,
          user.id,
          now + 1800000,
          now + 43200000,
        );
        sql(
          "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) VALUES(?,?,?,?,?)",
        ).run(user.id, "login", ctx.user, requestId, now);
        return execute("me", { session });
      });
    const actor = sql(
      "SELECT u.id,u.public_id,u.name,u.role,u.domain,u.specialty,u.timezone,s.idle_until,s.absolute_until FROM sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=? AND u.active=1 AND idle_until>? AND absolute_until>?",
    ).get(session, now, now);
    if (!actor) {
      if (
        sql(
          "SELECT 1 FROM replaced_sessions WHERE token_hash=? AND expires_at>?",
        ).get(session, now)
      )
        fail(401, "SESSION_REPLACED");
      fail(401, "UNAUTHENTICATED");
    }
    if (now >= nextPresenceCleanup) {
      for (const [key, until] of onlineUntil) {
        if (until <= now) onlineUntil.delete(key);
      }
      nextPresenceCleanup = now + 60000;
    }
    if (actor.role !== "ceo") {
      onlineUntil.set(
        session,
        Math.min(now + 120000, actor.idle_until, actor.absolute_until),
      );
    }
    // Passive identity checks and stream heartbeats must not count as user activity.
    if (
      op !== "me" &&
      op !== "lookups" &&
      op !== "events" &&
      op !== "users" &&
      actor.idle_until - now < 1740000
    )
      sql("UPDATE sessions SET idle_until=? WHERE token_hash=?").run(
        Math.min(now + 1800000, actor.absolute_until),
        session,
      );
    const ceo = actor.role === "ceo",
      manager = actor.role === "manager",
      lead = actor.role === "team_lead",
      senior = actor.role === "senior",
      trainee = actor.role === "trainee";
    function pendingFactor() {
      const k = randomBytes(20),
        expiresAt = now + 300000;
      sql("INSERT OR REPLACE INTO pending_mfa VALUES(?,?,?,0)").run(
        actor.id,
        seal(k, secret),
        expiresAt,
      );
      return { secret: base32(k), expiresAt };
    }
    if (op === "factorCredential")
      return sql("SELECT password_hash FROM users WHERE id=?").get(actor.id);
    if (op === "changePassword") {
      const updated = sql(
        "UPDATE users SET password_hash=?,version=version+1,updated_at=? WHERE id=? AND password_hash=?",
      ).run(ctx.passwordHash, now, actor.id, ctx.verifiedHash);
      if (!updated.changes) fail(403, "INVALID_CURRENT_PASSWORD");
      sql("DELETE FROM sessions WHERE user_id=?").run(actor.id);
      sql(
        "DELETE FROM auth_tokens WHERE user_id=? AND consumed_at IS NULL",
      ).run(actor.id);
      sql("DELETE FROM pending_mfa WHERE user_id=?").run(actor.id);
      audit(actor.public_id);
      return { ok: true };
    }
    if (op === "mfaStatus")
      return {
        enrolled: !!sql("SELECT 1 FROM mfa_credentials WHERE user_id=?").get(
          actor.id,
        ),
        recoveryCodesRemaining: sql(
          "SELECT count(*) n FROM recovery_codes WHERE user_id=? AND consumed_at IS NULL",
        ).get(actor.id).n,
      };
    if (op === "enrollFactor") {
      if (
        !ctx.verifiedHash ||
        sql("SELECT password_hash FROM users WHERE id=?").get(actor.id)
          .password_hash !== ctx.verifiedHash
      )
        fail(403, "FORBIDDEN");
      if (sql("SELECT 1 FROM mfa_credentials WHERE user_id=?").get(actor.id))
        fail(409, "ALREADY_ENROLLED");
      return pendingFactor();
    }
    if (op === "resetFactor" || op === "disableFactor") {
      if (
        !ctx.verifiedHash ||
        sql("SELECT password_hash FROM users WHERE id=?").get(actor.id)
          .password_hash !== ctx.verifiedHash
      )
        fail(403, "FORBIDDEN");
      if (!sql("SELECT 1 FROM mfa_credentials WHERE user_id=?").get(actor.id))
        fail(409, "NOT_ENROLLED");
      // Proof of the current factor: an authenticator code (not replayable) or a recovery code (consumed). A 401
      // here would end the session in the browser, so a wrong code is a 403. The old factor and recovery codes keep
      // working until confirmFactor replaces them, so an abandoned reset changes nothing else.
      try {
        verifyFactor(db, actor.id, secret, body.otp, true, now);
      } catch (error) {
        if (error.status === 401) fail(403, "INVALID_FACTOR");
        throw error;
      }
      audit(actor.public_id);
      if (op === "disableFactor") {
        for (const table of [
          "mfa_credentials",
          "pending_mfa",
          "recovery_codes",
        ])
          sql(`DELETE FROM ${table} WHERE user_id=?`).run(actor.id);
        sql("DELETE FROM sessions WHERE user_id=? AND token_hash<>?").run(
          actor.id,
          session,
        );
        return sql(
          "UPDATE users SET version=version+1,updated_at=? WHERE id=? RETURNING email",
        ).get(now, actor.id);
      }
      return pendingFactor();
    }
    if (op === "confirmFactor") {
      const row = sql(
        "UPDATE pending_mfa SET attempts=attempts+1 WHERE user_id=? AND expires_at>? AND attempts<5 RETURNING secret",
      ).get(actor.id, now);
      // Same ±1 step window as login (verifyFactor): a code read near the end of its 30 s period, or a phone
      // clock a few seconds off, must still enrol. The matched step is stored so that code cannot be replayed.
      const current = Math.floor(now / 30000),
        key = row && unseal(row.secret, secret),
        step = key
          ? [current, current - 1, current + 1].find((n) =>
              equal(totp(key, n), body.otp),
            )
          : undefined;
      if (step === undefined) fail(403, "INVALID_FACTOR");
      return transaction(db, () => {
        // A reset replaces the old factor and its recovery codes; a first enrolment has neither.
        sql("DELETE FROM recovery_codes WHERE user_id=?").run(actor.id);
        sql("INSERT OR REPLACE INTO mfa_credentials VALUES(?,?,?)").run(
          actor.id,
          row.secret,
          step,
        );
        const codes = Array.from({ length: 8 }, () =>
          randomBytes(20).toString("hex"),
        );
        for (const code of codes)
          sql("INSERT INTO recovery_codes VALUES(?,?,NULL)").run(
            actor.id,
            hash(code),
          );
        sql("DELETE FROM pending_mfa WHERE user_id=?").run(actor.id);
        sql("DELETE FROM sessions WHERE user_id=?").run(actor.id);
        audit(actor.public_id);
        return { codes };
      });
    }
    if (op === "lookups") return lookups(sql, contract);
    if (op === "me")
      return {
        id: actor.public_id,
        name: actor.name,
        role: actor.role,
        domain: actor.domain,
        specialty: actor.specialty,
        timezone: actor.timezone,
        canManageUsers: ceo,
        canAccessSoftware:
          !isMarketingRole(actor.role) && actor.role !== "bug_reporter",
        canReportBugs: actor.role === "bug_reporter",
        canOverseeMarketing:
          ceo || actor.role === "marketing_department_manager",
        canAccessMarketing: ceo || isMarketingRole(actor.role),
        canManageMarketing:
          ceo ||
          ["marketing_department_manager", "marketing_manager"].includes(
            actor.role,
          ),
        canCreateProject: ceo || manager,
        preferences: admin({ op: "preferences", actor, sql }),
        sessionInstance: mac(secret, "instance:" + session),
        csrfToken: mac(secret, "session:" + session),
      };
    if (
      [
        "bugProjects",
        "myBugReports",
        "reportBug",
        "checkBugProject",
        "bugComments",
        "commentOnBug",
        "reopenBug",
      ].includes(op)
    ) {
      if (actor.role !== "bug_reporter") fail(403, "FORBIDDEN");
      return bugWorkspace({
        db,
        op,
        actor,
        ctx,
        sql,
        one,
        page,
        event,
        audit,
        now,
      });
    }
    if (
      actor.role === "bug_reporter" &&
      !["logout", "preferences", "updatePreferences"].includes(op)
    )
      fail(403, "FORBIDDEN");
    if (op.startsWith("marketing"))
      return marketing({
        bindings,
        op,
        actor,
        body,
        params,
        query,
        sql,
        one,
        page,
        audit,
        current,
        after: ctx.after,
      });
    if (
      isMarketingRole(actor.role) &&
      !["logout", "preferences", "updatePreferences"].includes(op)
    )
      fail(403, "FORBIDDEN");
    const hasProject = ceo
      ? "1"
      : "EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=$actor AND pm.removed_at IS NULL)" +
        (manager
          ? " AND p.owner_id=$actor"
          : lead
            ? " AND p.team_lead_id=$actor"
            : "");
    const taskScope = trainee
      ? " AND (t.assignee_id=$actor OR t.reporter_id=$actor)"
      : "";
    if (op === "softwareAnalytics") {
      const personal = trainee || actor.role === "junior";
      const visible =
        "SELECT t.id,t.state status,t.assignee_id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.archived_at IS NULL AND p.archived=0 AND " +
        hasProject +
        (personal ? " AND t.assignee_id=$actor" : "");
      return taskAnalytics({
        visible,
        shared: false,
        personal,
        sql,
        bindings,
        page,
      });
    }
    const selectProject =
      "SELECT p.id,p.public_id,p.name,p.key,p.version,p.archived,p.owner_id,p.team_lead_id,(SELECT public_id FROM users WHERE id=p.team_lead_id) lead_public,p.description,p.status,p.start_date,p.due_date,p.timezone,(SELECT public_id FROM users WHERE id=p.owner_id) AS owner FROM projects p WHERE " +
      hasProject;
    const selectTask =
      "SELECT t.id,t.public_id,t.number,t.title,t.state,t.version,t.project_id,t.updated_at,p.public_id AS project_public,p.key AS project_key,CASE WHEN t.type='bug' AND t.state<>'cancelled' THEN (SELECT group_concat(destination) FROM bug_transitions WHERE source=t.state) ELSE (SELECT group_concat(dest.category) FROM workflow_transitions edge JOIN workflow_statuses dest ON dest.id=edge.to_id WHERE edge.project_id=t.project_id AND edge.from_id=pos.status_id) END destinations,t.assignee_id,t.reviewer_id,t.reporter_id,t.auto_close_at,a.name AS assignee_name,a.role AS assignee_role,a.public_id AS assignee,r.public_id AS reviewer,p.archived,pl.due_date,pl.priority,pl.estimate_minutes,sp.public_id AS sprint,mi.public_id AS milestone,parent.public_id AS parent,pos.rank,pos.status_id,w.public_id AS column_id,t.description,t.type,t.start_date,t.blocked_reason,t.review_required,(SELECT public_id FROM users WHERE id=t.reporter_id) reporter FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN users a ON a.id=t.assignee_id LEFT JOIN users r ON r.id=t.reviewer_id JOIN task_positions pos ON pos.task_id=t.id JOIN workflow_statuses w ON w.id=pos.status_id LEFT JOIN task_plans pl ON pl.task_id=t.id LEFT JOIN sprints sp ON sp.id=pl.sprint_id LEFT JOIN milestones mi ON mi.id=pl.milestone_id LEFT JOIN tasks parent ON parent.id=pl.parent_id WHERE t.archived_at IS NULL AND " +
      hasProject +
      taskScope;
    function bindings(q, args = {}) {
      return q.includes("$actor") ? { actor: actor.id, ...args } : args;
    }
    function one(q, args) {
      const row = sql(q).get(bindings(q, args));
      if (!row) fail(404, "NOT_FOUND");
      return row;
    }
    function project(id) {
      return one(
        selectProject +
          " AND p.public_id=$id" +
          (trainee
            ? " AND EXISTS(SELECT 1 FROM tasks t WHERE t.project_id=p.id AND t.archived_at IS NULL" +
              taskScope +
              ")"
            : ""),
        { id },
      );
    }
    function task(id) {
      return one(selectTask + " AND t.public_id=$id", { id });
    }
    const projectDto = (p) => ({
      id: p.public_id,
      key: p.key,
      name: p.name,
      version: p.version,
      ownerId: p.owner,
      teamLeadId: p.lead_public,
      canAddMembers: !p.archived && (ceo || manager || lead),
      canAssignLead: !p.archived && (ceo || manager),
      canShareStaff: !p.archived && (ceo || manager),
      description: p.description,
      status: p.status,
      startDate: p.start_date,
      dueDate: p.due_date,
      timezone: p.timezone,
      archived: !!p.archived,
      canCreateTask: !p.archived && !trainee,
      canPlanSprint: !p.archived && (ceo || manager || senior || lead),
      canManageSprint: !p.archived && (ceo || manager || lead),
      canConfigureWorkflow: !p.archived && (ceo || manager),
      canExport: true,
      canManage: !p.archived && (ceo || manager),
    });
    const work = (t) => mayWork(actor, t);
    const review = (t) => mayReview(actor, t);
    const allowed = (t) =>
      !work(t)
        ? []
        : t.type === "bug" && t.state !== "cancelled"
          ? bugDestinations(t, review(t))
          : [
              ...new Set(
                (t.destinations ?? "")
                  .split(",")
                  .filter(
                    (n) =>
                      n &&
                      (n !== "cancelled" || ceo || manager) &&
                      (n !== "done" ||
                        !t.review_required ||
                        (t.state === "review" && review(t))) &&
                      (!["review", "done", "cancelled"].includes(t.state) ||
                        review(t)) &&
                      (n !== "review" ||
                        !t.review_required ||
                        t.reviewer_id !== null),
                  ),
              ),
            ];
    const taskDto = (t) => ({
      id: t.public_id,
      projectId: t.project_public,
      projectKey: t.project_key,
      allowedStates: allowed(t),
      canSetDates: mayAssign(actor, t),
      canSetReviewRequired:
        !t.archived && (ceo || manager) && t.state !== "review",
      title: t.title,
      number: t.number,
      state: t.state,
      description: t.description,
      type: t.type,
      startDate: t.start_date,
      blockedReason: t.blocked_reason,
      reviewRequired: !!t.review_required,
      reporterId: t.reporter,
      canAssign: mayAssign(actor, t),
      canArchive: mayAssign(actor, t) && (ceo || manager || lead),
      canComment: !t.archived,
      canTransition: work(t),
      columnId: t.column_id,
      rank: t.rank,
      sprintId: t.sprint,
      milestoneId: t.milestone,
      parentId: t.parent,
      dueDate: t.due_date,
      priority: t.priority ?? "normal",
      estimateMinutes: t.estimate_minutes ?? 0,
      assigneeId: t.assignee,
      assigneeName: t.assignee_name,
      board: t.type === "bug" && t.state !== "cancelled" ? "bugs" : "tasks",
      autoCloseAt: t.auto_close_at,
      reviewerId: t.reviewer,
      version: t.version,
      canEdit: work(t),
      canReview: t.state === "review" && !t.auto_close_at && review(t),
    });
    function page(base, column, args, format, order = "asc") {
      const limit = query.limit ?? 25,
        scope = JSON.stringify([
          actor.public_id,
          op,
          params,
          Object.entries(query)
            .filter(([k]) => !["cursor", "limit"].includes(k))
            .sort(),
        ]);
      const desc = ["desc", "updated"].includes(order),
        term = {
          rank: "pos.rank",
          updated: "t.updated_at",
          number: "t.number",
          due: "coalesce(cast(replace(pl.due_date,'-','') as integer),99999999)",
        }[order];
      let after = desc ? Number.MAX_SAFE_INTEGER : 0,
        rank = desc ? Number.MAX_SAFE_INTEGER : 0;
      if (query.cursor) {
        const [id, sig, ...extra] = query.cursor.split(".");
        if (
          extra.length ||
          !/^\d+_\d+$/.test(id) ||
          !equal(sig, mac(secret, scope + id))
        )
          fail(400, "INVALID_CURSOR");
        [rank, after] = id.split("_").map(Number);
        if (!Number.isSafeInteger(after) || !Number.isSafeInteger(rank))
          fail(400, "INVALID_CURSOR");
      }
      const dir = desc ? " DESC" : " ASC";
      const q =
        base +
        (term
          ? " AND (" +
            term +
            "," +
            column +
            ")" +
            (desc ? "<" : ">") +
            "($rank,$after) ORDER BY " +
            term +
            dir +
            "," +
            column +
            dir
          : " AND " +
            column +
            (desc
              ? "<$after ORDER BY " + column + " DESC"
              : ">$after ORDER BY " + column)) +
        " LIMIT $limit";
      const rows = sql(q).all(
        bindings(q, {
          ...args,
          ...(term ? { rank } : {}),
          after,
          limit: limit + 1,
        }),
      );
      const more = rows.length > limit;
      if (more) rows.pop();
      const row = rows.at(-1),
        last =
          ({
            rank: row?.rank,
            updated: row?.updated_at,
            number: row?.number,
            due: row?.due_date
              ? Number(row.due_date.replaceAll("-", ""))
              : 99999999,
          }[order] ?? 0) +
          "_" +
          row?.id;
      return {
        items: rows.map(format),
        hasMore: more,
        nextCursor: more ? last + "." + mac(secret, scope + last) : null,
      };
    }
    const commentSelect =
      "SELECT c.id,c.public_id,c.body,c.created_at,(SELECT public_id FROM comments parent WHERE parent.id=c.parent_id) parent,u.public_id AS author FROM comments c JOIN users u ON u.id=c.author_id WHERE c.task_id=$task";
    const commentDto = (c) => ({
      id: c.public_id,
      parentId: c.parent,
      body: c.body,
      createdAt: c.created_at,
      authorId: c.author,
    });
    function audit(target) {
      sql(
        "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) VALUES(?,?,?,?,?)",
      ).run(actor.id, op, target, requestId, now);
    }
    function event(t, mentions = []) {
      const id = sql(
        "INSERT INTO task_events(task_id,actor_id,event_type,state,reason,occurred_at) VALUES(?,?,?,?,?,?)",
      ).run(
        t.id,
        actor.id,
        op,
        t.state,
        body.reason ?? null,
        now,
      ).lastInsertRowid;
      sql(
        "INSERT OR IGNORE INTO notifications(recipient_id,event_id) SELECT user_id,? FROM task_watchers WHERE task_id=? AND user_id<>?",
      ).run(id, t.id, actor.id);
      for (const recipient of new Set([
        t.assignee_id,
        t.reviewer_id,
        t.reporter_id,
        ...mentions,
      ]))
        if (recipient && recipient !== actor.id)
          sql(
            "INSERT OR IGNORE INTO notifications(recipient_id,event_id) VALUES(?,?)",
          ).run(recipient, id);
    }
    function current(row) {
      if (row.version !== body.expectedVersion) fail(409, "STALE_VERSION");
    }
    function member(p, id) {
      return one(
        "SELECT u.id,u.role FROM users u JOIN project_members m ON m.user_id=u.id WHERE m.project_id=$pid AND u.public_id=$uid AND u.active=1 AND m.removed_at IS NULL AND u.role<>'bug_reporter' AND (u.role<>'team_lead' OR u.id=(SELECT team_lead_id FROM projects WHERE id=$pid))",
        { pid: p.id, uid: id },
      );
    }
    const p = params.project ? project(params.project) : null,
      t = params.task ? task(params.task) : null;
    const shared = {
      op,
      p,
      t,
      params,
      body,
      actor,
      ceo,
      manager,
      lead,
      senior,
      trainee,
      sql,
      page,
      one,
      now,
      transaction,
      db,
      member,
      current,
      work,
      task,
      taskDto,
      selectTask,
      audit,
      event,
    };
    if (op === "workflow") return readFlow(db, p.id);
    if (op === "configureFlow")
      return transaction(db, () => {
        if (!ceo && !manager) fail(403, "FORBIDDEN");
        if (p.archived) fail(409, "ARCHIVED");
        current(p);
        const flow = configureFlow(db, p, body);
        audit(p.public_id);
        return flow;
      });
    if (op === "reviewTask") {
      if (t.state !== "review" || t.auto_close_at)
        fail(409, "INVALID_TRANSITION");
      return execute("transition", {
        ...ctx,
        body: {
          expectedVersion: body.expectedVersion,
          state: body.decision === "approve" ? "done" : "active",
          reason: body.reason,
        },
      });
    }
    if (op === "bulkTransition") {
      if (new Set(body.items.map((i) => i.id)).size !== body.items.length)
        fail(400, "DUPLICATE_ITEM");
      return transaction(db, () => ({
        items: body.items.map((i) => {
          if (task(i.id).project_id !== p.id) fail(404, "NOT_FOUND");
          return execute("transition", {
            ...ctx,
            params: { task: i.id },
            key: undefined,
            body: {
              state: body.state,
              reason: body.reason,
              expectedVersion: i.expectedVersion,
            },
          });
        }),
      }));
    }
    if (op === "reviewQueue")
      return page(
        selectTask +
          " AND t.state='review' AND t.auto_close_at IS NULL AND t.reviewer_id=$actor AND p.archived=0",
        "t.id",
        {},
        taskDto,
      );
    if (op === "subtasks")
      return page(
        selectTask + " AND pl.parent_id=$pid",
        "t.id",
        { pid: t.id },
        taskDto,
      );
    if (op === "activity") {
      const q =
        "SELECT e.id,e.public_id,t.public_id task,e.event_type,e.occurred_at FROM task_events e JOIN tasks t ON t.id=e.task_id JOIN projects p ON p.id=t.project_id WHERE t.archived_at IS NULL AND p.archived=0 AND " +
        hasProject +
        taskScope;
      return page(
        q,
        "e.id",
        {},
        (r) => ({
          id: r.public_id,
          taskId: r.task,
          type: r.event_type,
          occurredAt: r.occurred_at,
        }),
        "desc",
      );
    }
    // Only a count crosses project visibility boundaries. Reuse this predicate at write time.
    const otherAssignments =
      "(SELECT count(*) FROM project_members m JOIN projects assigned ON assigned.id=m.project_id WHERE m.user_id=u.id AND m.project_id<>$pid AND m.removed_at IS NULL AND assigned.archived=0 AND assigned.status<>'completed' AND (u.role<>'team_lead' OR assigned.team_lead_id=u.id))";
    if (op === "memberCandidates") {
      const selectingLead = query.purpose === "lead";
      if (!ceo && !manager && (!lead || selectingLead)) fail(403, "FORBIDDEN");
      const candidates = selectingLead
        ? "u.role='team_lead'"
        : "u.role IN ('senior','junior','trainee','bug_reporter')" +
          (lead ? " AND u.role<>'bug_reporter'" : "") +
          " AND NOT EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=$pid AND m.user_id=u.id AND m.removed_at IS NULL)";
      return page(
        "SELECT u.id,u.public_id,u.name,u.role,u.specialty," +
          otherAssignments +
          " assignment_count FROM users u WHERE u.active=1 AND " +
          candidates +
          (query.q ? " AND instr(lower(u.name),lower($q))>0" : ""),
        "u.id",
        { pid: p.id, ...(query.q ? { q: query.q } : {}) },
        (u) => ({
          id: u.public_id,
          name: u.name,
          role: u.role,
          specialty: u.specialty,
          activeProjectCount: u.assignment_count,
        }),
      );
    }
    if (op === "companyDashboard") {
      if (!ceo) fail(403, "FORBIDDEN");
      const counts = sql(
        "SELECT (SELECT count(*) FROM projects WHERE archived=0) projects,(SELECT count(*) FROM users WHERE active=1) activeAccounts,count(*) FILTER(WHERE t.state NOT IN('done','cancelled') AND pl.due_date<pm_today(p.timezone)) overdue,count(*) FILTER(WHERE t.state='done' AND EXISTS(SELECT 1 FROM task_events e WHERE e.task_id=t.id AND e.event_type IN('transition','move','autoCloseBug') AND e.state='done' AND e.occurred_at>=?)) doneLast30Days FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN task_plans pl ON pl.task_id=t.id WHERE t.archived_at IS NULL AND p.archived=0",
      ).get(now - 30 * 86400000);
      return {
        ...counts,
        states: sql(
          "SELECT state,count(*) count FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.archived_at IS NULL AND p.archived=0 GROUP BY state",
        ).all(),
      };
    }
    if (op === "capacity") {
      const q =
        "SELECT u.id,u.public_id,u.name,m.capacity_minutes,coalesce((SELECT sum(pl.estimate_minutes) FROM tasks t JOIN task_plans pl ON pl.task_id=t.id WHERE t.assignee_id=u.id AND t.project_id=m.project_id AND t.archived_at IS NULL AND t.state NOT IN (\'done\',\'cancelled\')),0) minutes FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=$pid AND m.removed_at IS NULL AND u.active=1 AND u.role<>'bug_reporter'" +
        (!ceo && !manager && !lead && !senior ? " AND u.id=$actor" : "");
      return page(q, "u.id", { pid: p.id }, (r) => ({
        userId: r.public_id,
        name: r.name,
        weeklyMinutes: r.capacity_minutes,
        estimatedOpenMinutes: r.minutes,
      }));
    }
    if (op === "storage") {
      if (!ceo) fail(403, "FORBIDDEN");
      return {
        uploadBytes: sql(
          "SELECT coalesce(sum(size_bytes),0) n FROM attachments",
        ).get().n,
        uploadLimitBytes: 1073741824,
        lastBackupAt: sql(
          "SELECT max(updated_at) at FROM jobs WHERE type='backup' AND state='done'",
        ).get().at,
      };
    }
    if (op === "watchState")
      return {
        watching: !!sql(
          "SELECT 1 FROM task_watchers WHERE task_id=? AND user_id=?",
        ).get(t.id, actor.id),
      };
    if (op === "startTimer" || op === "stopTimer") {
      if (!work(t)) fail(403, "FORBIDDEN");
      return transaction(db, () => {
        if (op === "startTimer") {
          sql("INSERT INTO active_timers VALUES(?,?,?)").run(
            actor.id,
            t.id,
            now,
          );
          audit(t.public_id);
          return { startedAt: now, taskId: t.public_id };
        }
        const timer = sql(
          "DELETE FROM active_timers WHERE user_id=? AND task_id=? RETURNING started_at",
        ).get(actor.id, t.id);
        if (!timer) fail(409, "NO_TIMER");
        const id = randomUUID(),
          minutes = Math.floor((now - timer.started_at) / 60000);
        sql(
          "INSERT INTO time_entries(public_id,task_id,user_id,started_at,ended_at,duration_minutes) VALUES(?,?,?,?,?,?)",
        ).run(
          id,
          t.id,
          actor.id,
          timer.started_at,
          Math.max(now, timer.started_at + 1),
          minutes,
        );
        event(t);
        audit(id);
        return {
          id,
          userId: actor.public_id,
          startedAt: timer.started_at,
          endedAt: Math.max(now, timer.started_at + 1),
          minutes,
        };
      });
    }
    if (
      [
        "attachments",
        "upload",
        "download",
        "events",
        "backup",
        "job",
        "jobResult",
        "exportCsv",
        "metrics",
        "burndown",
      ].includes(op)
    )
      return extras({
        ...shared,
        ctx,
        query,
        hasProject,
        taskScope,
        bindings,
        project,
      });
    if (
      [
        "users",
        "invite",
        "resendInvite",
        "activate",
        "deactivate",
        "changeRole",
        "changeSpecialty",
        "resetToken",
        "resetUserFactor",
        "audit",
        "preferences",
        "updatePreferences",
      ].includes(op)
    )
      return admin({
        ...shared,
        onlineUntil,
        verifiedHash: ctx.verifiedHash,
        query,
      });
    if (
      [
        "sprints",
        "milestones",
        "labels",
        "createSprint",
        "createMilestone",
        "createLabel",
        "startSprint",
        "closeSprint",
        "checklist",
        "timeEntries",
        "dependencies",
        "taskLabels",
        "history",
        "watch",
        "checkItem",
        "addChecklistItem",
        "logTime",
        "tagTask",
        "addDependency",
        "planTask",
        "archiveTask",
      ].includes(op)
    )
      return planning(shared);
    function assignProjectLead(pid, previous) {
      if (!("teamLeadId" in body)) return;
      const next =
        body.teamLeadId === null
          ? null
          : one(
              "SELECT id FROM users WHERE public_id=$id AND role='team_lead' AND active=1",
              { id: body.teamLeadId },
            ).id;
      if (previous === next) return;
      if (previous !== null) {
        if (
          sql(
            "SELECT 1 FROM tasks WHERE project_id=? AND archived_at IS NULL AND state NOT IN ('done','cancelled') AND (assignee_id=? OR reviewer_id=?)",
          ).get(pid, previous, previous) ||
          sql(
            "SELECT 1 FROM active_timers a JOIN tasks t ON t.id=a.task_id WHERE t.project_id=? AND a.user_id=?",
          ).get(pid, previous)
        )
          fail(409, "REASSIGN_FIRST");
        sql(
          "UPDATE project_members SET removed_at=? WHERE project_id=? AND user_id=?",
        ).run(now, pid, previous);
      }
      if (next !== null)
        sql(
          "INSERT INTO project_members(project_id,user_id) VALUES(?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET removed_at=NULL",
        ).run(pid, next);
      sql("UPDATE projects SET team_lead_id=? WHERE id=?").run(next, pid);
    }
    function projectFields(existing) {
      let owner = existing?.owner_id ?? actor.id;
      if (body.ownerId) {
        if (!ceo && body.ownerId !== actor.public_id) fail(403, "FORBIDDEN");
        owner = one(
          "SELECT id FROM users WHERE public_id=$id AND active=1 AND role IN('ceo','manager')",
          { id: body.ownerId },
        ).id;
      }
      const zone = body.timezone ?? existing?.timezone ?? "UTC";
      try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
      } catch {
        fail(400, "INVALID_TIMEZONE");
      }
      const start =
          "startDate" in body ? body.startDate : (existing?.start_date ?? null),
        due = "dueDate" in body ? body.dueDate : (existing?.due_date ?? null);
      if (start && due && start > due) fail(400, "INVALID_INTERVAL");
      return [
        body.name ?? existing.name,
        body.description ?? existing?.description ?? "",
        body.status ?? existing?.status ?? "active",
        start,
        due,
        zone,
        owner,
      ];
    }
    if (op === "editProject")
      return transaction(db, () => {
        if (!ceo && !manager) fail(403, "FORBIDDEN");
        if (p.archived) fail(409, "ARCHIVED");
        current(p);
        const fields = projectFields(p);
        sql(
          "UPDATE projects SET name=?,description=?,status=?,start_date=?,due_date=?,timezone=?,owner_id=?,version=version+1,updated_at=? WHERE id=?",
        ).run(...fields, now, p.id);
        sql(
          "INSERT INTO project_members(project_id,user_id) VALUES(?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET removed_at=NULL",
        ).run(p.id, fields.at(-1));
        assignProjectLead(p.id, p.team_lead_id);
        audit(p.public_id);
        return projectDto(project(p.public_id));
      });
    const filters = {},
      clauses = [];
    for (const [key, col] of [
      ["state", "t.state"],
      ["sprintId", "sp.public_id"],
      ["columnId", "w.public_id"],
      ["assigneeId", "a.public_id"],
      ["dueFrom", "pl.due_date"],
      ["dueTo", "pl.due_date"],
    ])
      if (query[key]) {
        filters[key] = query[key];
        clauses.push(
          " AND " +
            col +
            ({ dueFrom: ">=", dueTo: "<=" }[key] ?? "=") +
            "$" +
            key,
        );
      }
    if (op === "tasks" && query.board)
      clauses.push(
        query.board === "bugs"
          ? " AND t.type='bug' AND t.state<>'cancelled'"
          : " AND (t.type<>'bug' OR t.state='cancelled')",
      );
    if (query.q && op === "tasks") {
      filters.search = query.q;
      clauses.push(" AND instr(lower(t.title),lower($search))>0");
    }
    if (
      query.dueFrom &&
      query.dueTo &&
      (query.dueFrom > query.dueTo ||
        Date.parse(query.dueTo) - Date.parse(query.dueFrom) > 366 * 86400000)
    )
      fail(400, "INVALID_INTERVAL");
    if (op === "search") {
      const terms = query.q?.match(/[\p{L}\p{N}]+/gu);
      if (!terms?.length) fail(400, "SEARCH_REQUIRED");
      return page(
        selectTask +
          " AND p.archived=0 AND t.id IN (SELECT rowid FROM task_search WHERE task_search MATCH $match)",
        "t.id",
        {
          match: terms
            .slice(0, 8)
            .map((x) => '"' + x + '"*')
            .join(" AND "),
        },
        taskDto,
      );
    }
    if (op === "dashboard") {
      const q =
        "SELECT count(*) FILTER(WHERE t.assignee_id=$actor) assigned,count(*) FILTER(WHERE t.reviewer_id=$actor AND t.state='review' AND t.auto_close_at IS NULL) reviewRequests,count(*) FILTER(WHERE pl.due_date<pm_today(p.timezone)) overdue FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN task_plans pl ON pl.task_id=t.id WHERE p.archived=0 AND t.archived_at IS NULL AND t.state NOT IN ('done','cancelled') AND " +
        hasProject +
        taskScope;
      return sql(q).get(bindings(q));
    }
    if (op === "notifications" || op === "readNotification") {
      const q =
        "SELECT n.id,n.public_id,t.public_id task,coalesce(u.name,'System') actor_name,e.event_type,e.occurred_at,n.read_at FROM notifications n JOIN task_events e ON e.id=n.event_id LEFT JOIN users u ON u.id=e.actor_id JOIN tasks t ON t.id=e.task_id JOIN projects p ON p.id=t.project_id WHERE n.recipient_id=$actor AND t.archived_at IS NULL AND " +
        hasProject +
        taskScope;
      if (op === "notifications")
        return page(
          q,
          "n.id",
          {},
          (r) => ({
            id: r.public_id,
            taskId: r.task,
            type: r.event_type,
            actorName: r.actor_name,
            createdAt: r.occurred_at,
            read: !!r.read_at,
          }),
          "desc",
        );
      return transaction(db, () => {
        const row = one(q + " AND n.public_id=$id", {
          id: params.notification,
        });
        sql(
          "UPDATE notifications SET read_at=coalesce(read_at,?) WHERE id=?",
        ).run(now, row.id);
        audit(row.public_id);
        return { ok: true };
      });
    }
    switch (op) {
      case "projects":
        return page(
          selectProject +
            " AND p.archived=0" +
            (query.q
              ? " AND (instr(lower(p.name),lower($search)) OR instr(lower(p.key),lower($search)))"
              : "") +
            (trainee
              ? " AND EXISTS(SELECT 1 FROM tasks t WHERE t.project_id=p.id AND t.archived_at IS NULL" +
                taskScope +
                ")"
              : ""),
          "p.id",
          query.q ? { search: query.q } : {},
          projectDto,
        );
      case "project":
        return projectDto(p);
      case "task":
        return taskDto(t);
      case "tasks":
        return page(
          selectTask + " AND p.id=$pid" + clauses.join(""),
          "t.id",
          { pid: p.id, ...filters },
          taskDto,
          query.sort ?? (query.columnId ? "rank" : "asc"),
        );
      case "myWork":
        return page(
          selectTask +
            " AND (t.assignee_id=$actor OR (t.reviewer_id=$actor AND t.state='review' AND t.auto_close_at IS NULL)) AND p.archived=0" +
            clauses.join(""),
          "t.id",
          filters,
          taskDto,
          query.sort ?? "asc",
        );
      case "members":
        if (trainee) fail(403, "FORBIDDEN");
        return page(
          "SELECT u.id,u.public_id,u.name,u.role,u.specialty,m.capacity_minutes FROM users u JOIN project_members m ON m.user_id=u.id WHERE m.project_id=$pid AND u.active=1 AND m.removed_at IS NULL",
          "u.id",
          { pid: p.id },
          (u) => ({
            id: u.public_id,
            name: u.name,
            role: u.role,
            capacityMinutes: u.capacity_minutes,
            specialty: u.specialty,
          }),
        );
      case "comments":
        return page(commentSelect, "c.id", { task: t.id }, commentDto);
      case "report": {
        const q =
          "SELECT COUNT(*) total,COUNT(*) FILTER(WHERE state='done') done FROM tasks t WHERE t.project_id=$pid AND t.archived_at IS NULL AND state<>'cancelled'" +
          (["trainee", "junior"].includes(actor.role)
            ? " AND t.assignee_id=$actor"
            : "");
        const row = sql(q).get(bindings(q, { pid: p.id }));
        return { ...row, progress: row.total ? row.done / row.total : null };
      }
    }
    if (op === "createProject" && !ceo && !manager) fail(403, "FORBIDDEN");
    if (p?.archived || t?.archived) fail(409, "ARCHIVED");
    return transaction(db, () => {
      const digest = hash(JSON.stringify([params, body]));
      if (key) {
        const saved = sql(
          "SELECT target,digest FROM idempotency_keys WHERE actor_id=? AND operation=? AND key=? AND expires_at>?",
        ).get(actor.id, op, key, now);
        if (saved) {
          if (saved.digest !== digest) fail(409, "KEY_REUSED");
          if (op === "createProject") return projectDto(project(saved.target));
          if (op === "createTask") return taskDto(task(saved.target));
          return commentDto(
            one(commentSelect + " AND c.public_id=$id", {
              task: t.id,
              id: saved.target,
            }),
          );
        }
      }
      let result;
      if (op === "logout") {
        sql("DELETE FROM sessions WHERE token_hash=?").run(session);
        audit(actor.public_id);
        return { ok: true };
      }
      if (op === "createProject") {
        const id = randomUUID();
        const fields = projectFields(null);
        const pid = sql(
          "INSERT INTO projects(public_id,key,name,description,status,start_date,due_date,timezone,owner_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        ).run(id, body.key, ...fields, now).lastInsertRowid;
        sql("INSERT INTO project_members(project_id,user_id) VALUES(?,?)").run(
          pid,
          fields.at(-1),
        );
        assignProjectLead(pid, null);
        result = projectDto(project(id));
      } else if (["addMember", "removeMember", "archiveProject"].includes(op)) {
        if (!mayManage(actor.role) && !(lead && op === "addMember"))
          fail(403, "FORBIDDEN");
        current(p);
        if (op === "addMember") {
          const u = one(
            "SELECT u.id,u.role," +
              otherAssignments +
              " assignment_count FROM users u WHERE u.public_id=$id AND u.active=1 AND u.domain <> 'marketing'",
            { id: body.userId, pid: p.id },
          );
          if (u.role === "team_lead") fail(409, "USE_LEAD_ASSIGNMENT");
          if (lead) {
            if (!["senior", "junior", "trainee"].includes(u.role))
              fail(403, "FORBIDDEN");
            if (u.assignment_count) fail(409, "STAFFING_APPROVAL_REQUIRED");
          }
          sql(
            "INSERT INTO project_members(project_id,user_id,capacity_minutes) VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET removed_at=NULL,capacity_minutes=excluded.capacity_minutes",
          ).run(
            p.id,
            u.id,
            u.role === "bug_reporter" ? 0 : (body.capacityMinutes ?? 2400),
          );
        }
        if (op === "removeMember") {
          const u = one(
            "SELECT u.id FROM users u JOIN project_members m ON m.user_id=u.id WHERE u.public_id=$id AND m.project_id=$pid AND m.removed_at IS NULL",
            { id: params.user, pid: p.id },
          );
          if (
            sql(
              "SELECT 1 FROM active_timers a JOIN tasks t ON t.id=a.task_id WHERE t.project_id=? AND a.user_id=?",
            ).get(p.id, u.id)
          )
            fail(409, "TIMER_ACTIVE");
          if (
            u.id === p.owner_id ||
            u.id === p.team_lead_id ||
            sql(
              "SELECT 1 FROM tasks WHERE project_id=? AND archived_at IS NULL AND state NOT IN ('done','cancelled') AND (assignee_id=? OR reviewer_id=?) LIMIT 1",
            ).get(p.id, u.id, u.id)
          )
            fail(409, "MEMBER_IN_USE");
          sql(
            "UPDATE project_members SET removed_at=? WHERE project_id=? AND user_id=?",
          ).run(now, p.id, u.id);
        }
        if (
          op === "archiveProject" &&
          sql(
            "SELECT 1 FROM active_timers a JOIN tasks t ON t.id=a.task_id WHERE t.project_id=? LIMIT 1",
          ).get(p.id)
        )
          fail(409, "TIMER_ACTIVE");
        sql(
          "UPDATE projects SET archived=?,version=version+1,updated_at=? WHERE id=? AND version=?",
        ).run(Number(op === "archiveProject"), now, p.id, body.expectedVersion);
        result = projectDto(project(p.public_id));
      } else if (op === "createTask") {
        if (
          trainee ||
          (actor.role === "junior" && "startDate" in body) ||
          // Same rule as editTask: only the CEO or a manager may waive review.
          ("reviewRequired" in body && !ceo && !manager)
        )
          fail(403, "FORBIDDEN");
        const assignee = body.assigneeId
          ? member(p, body.assigneeId)
          : actor.role === "junior"
            ? member(p, actor.public_id)
            : null;
        const reviewer = body.reviewerId ? member(p, body.reviewerId) : null;
        if (lead && assignee && mayManage(assignee.role))
          fail(403, "FORBIDDEN");
        if (actor.role === "junior" && (assignee?.id !== actor.id || reviewer))
          fail(403, "FORBIDDEN");
        if (
          senior &&
          assignee &&
          assignee.id !== actor.id &&
          !["junior", "trainee"].includes(assignee.role)
        )
          fail(403, "FORBIDDEN");
        if (
          reviewer &&
          (!["ceo", "manager", "team_lead", "senior"].includes(reviewer.role) ||
            reviewer.id === assignee?.id)
        )
          fail(400, "INVALID_REVIEWER");
        const number = sql(
            "UPDATE projects SET next_number=next_number+1 WHERE id=? RETURNING next_number-1 AS n",
          ).get(p.id).n,
          id = randomUUID();
        sql(
          "INSERT INTO tasks(public_id,project_id,number,title,reporter_id,assignee_id,reviewer_id,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        ).run(
          id,
          p.id,
          number,
          body.title,
          actor.id,
          assignee?.id ?? null,
          reviewer?.id ?? null,
          now,
        );
        sql(
          "UPDATE tasks SET description=?,type=?,start_date=?,blocked_reason=?,review_required=? WHERE public_id=?",
        ).run(
          body.description ?? "",
          body.type ?? "task",
          body.startDate ?? null,
          body.blockedReason ?? null,
          Number(body.reviewRequired ?? true),
          id,
        );
        const created = task(id);
        event(created);
        result = taskDto(created);
      } else if (op === "comment") {
        const parent = body.parentId
          ? one(
              "SELECT id FROM comments WHERE task_id=$tid AND public_id=$id",
              { tid: t.id, id: body.parentId },
            ).id
          : null;
        const id = randomUUID();
        sql(
          "INSERT INTO comments(public_id,task_id,author_id,parent_id,body,created_at) VALUES(?,?,?,?,?,?)",
        ).run(id, t.id, actor.id, parent, body.body, now);
        const mentions = [];
        for (const mentioned of body.mentionIds ?? []) {
          const m = member({ id: t.project_id }, mentioned);
          if (
            m.role === "trainee" &&
            m.id !== t.assignee_id &&
            m.id !== t.reporter_id
          )
            fail(403, "FORBIDDEN");
          sql(
            "INSERT INTO task_mentions SELECT id,? FROM comments WHERE public_id=?",
          ).run(m.id, id);
          mentions.push(m.id);
        }
        event(t, mentions);
        result = {
          id,
          parentId: body.parentId ?? null,
          authorId: actor.public_id,
          createdAt: now,
          body: body.body,
        };
      } else if (op === "transition" || op === "move" || op === "editTask") {
        if (!work(t)) fail(403, "FORBIDDEN");
        current(t);
        if (op === "transition" || op === "move") {
          moveTask(
            db,
            t,
            body,
            op,
            review,
            manager || ceo,
            now,
            t.type === "bug" && t.state !== "cancelled"
              ? allowed(t)
              : undefined,
          );
        } else {
          if (
            "reviewRequired" in body &&
            ((!ceo && !manager) || t.state === "review")
          )
            fail(403, "FORBIDDEN");
          if (
            body.type &&
            body.type !== t.type &&
            (t.type === "bug" || body.type === "bug") &&
            (t.state === "review" ||
              sql("SELECT 1 FROM bug_reports WHERE task_id=?").get(t.id))
          )
            fail(409, "CONFLICT");
          if ("startDate" in body && !mayAssign(actor, t))
            fail(403, "FORBIDDEN");
          if (body.startDate && t.due_date && body.startDate > t.due_date)
            fail(400, "INVALID_INTERVAL");
          sql(
            "UPDATE tasks SET title=?,description=?,type=?,start_date=?,blocked_reason=?,review_required=?,version=version+1,updated_at=? WHERE id=?",
          ).run(
            body.title ?? t.title,
            body.description ?? t.description,
            body.type ?? t.type,
            "startDate" in body ? body.startDate : t.start_date,
            "blockedReason" in body ? body.blockedReason : t.blocked_reason,
            Number(body.reviewRequired ?? t.review_required),
            now,
            t.id,
          );
        }
        const updated = task(t.public_id);
        event(updated);
        result = taskDto(updated);
      } else fail(404, "NOT_FOUND");
      audit(result.id);
      if (key)
        sql(
          "INSERT OR REPLACE INTO idempotency_keys(actor_id,operation,key,digest,target,expires_at) VALUES(?,?,?,?,?,?)",
        ).run(actor.id, op, key, digest, result.id, now + 86400000);
      return result;
    });
  }
  const additional = new Set([
    "marketingCreateBrand",
    "marketingCreateTask",
    "createSprint",
    "createLabel",
    "createMilestone",
    "bulkTransition",
    "logTime",
    "addChecklistItem",
  ]);
  function dispatch(op, ctx = {}) {
    if (!ctx.key || !additional.has(op)) return execute(op, ctx);
    return transaction(db, () => {
      const me = execute("me", ctx),
        actor = sql("SELECT id FROM users WHERE public_id=?").get(me.id).id;
      if (ctx.params.project) execute("project", ctx);
      if (ctx.params.task) execute("task", ctx);
      const digest = hash(JSON.stringify([ctx.params, ctx.body])),
        now = Date.now();
      const saved = sql(
        "SELECT digest,response,role FROM idempotency_keys WHERE actor_id=? AND operation=? AND key=? AND expires_at>?",
      ).get(actor, op, ctx.key, now);
      if (saved) {
        if (saved.digest !== digest || saved.role !== me.role)
          fail(409, "KEY_REUSED");
        const result = JSON.parse(saved.response);
        if (op === "marketingCreateBrand" || op === "marketingCreateTask") {
          const brand =
            op === "marketingCreateBrand" ? result.id : ctx.params.brand;
          if (
            !execute("marketingBrand", { ...ctx, params: { brand } }).canManage
          )
            fail(403, "FORBIDDEN");
          return op === "marketingCreateBrand"
            ? execute("marketingBrand", { ...ctx, params: { brand } })
            : execute("marketingTask", {
                ...ctx,
                params: { marketingTask: result.id },
              });
        }
        if (op === "bulkTransition")
          return {
            items: result.items.map((i) =>
              execute("task", { ...ctx, params: { task: i.id } }),
            ),
          };
        return result;
      }
      const result = execute(op, { ...ctx, key: undefined });
      sql(
        "INSERT OR REPLACE INTO idempotency_keys VALUES(?,?,?,?,?,?,?,?)",
      ).run(
        actor,
        op,
        ctx.key,
        digest,
        result.id ?? ctx.params.project,
        now + 86400000,
        JSON.stringify(result),
        me.role,
      );
      return result;
    });
  }
  return (op, ctx) =>
    writeOperations.has(op) && op !== "confirmFactor"
      ? transaction(db, () => dispatch(op, ctx))
      : dispatch(op, ctx);
}

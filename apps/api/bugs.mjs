import { randomUUID } from "node:crypto";
import { fail, hash } from "./security.ts";
import { moveTask } from "./workflow.mjs";
import { checkStorage } from "./resources.mjs";

// Called inside the domain writer transaction for submissions, including replays.
export function bugWorkspace({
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
}) {
  const { params, body, key, file } = ctx;
  const projects =
    "SELECT p.id,p.public_id,p.key,p.name,p.owner_id FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=$actor AND m.removed_at IS NULL AND p.archived=0";
  if (op === "bugProjects")
    return page(projects, "p.id", {}, (p) => ({
      id: p.public_id,
      key: p.key,
      name: p.name,
    }));
  const p = one(projects + " AND p.public_id=$project", {
    project: params.project,
  });
  if (op === "checkBugProject") return { ok: true };
  const reports = `SELECT t.id,t.public_id,t.number,t.state,t.version,t.auto_close_at,t.project_id,pos.status_id,
      (t.type='bug' AND (t.state='done' OR (t.state='review' AND t.auto_close_at IS NOT NULL))
       AND EXISTS(SELECT 1 FROM bug_transitions WHERE source=t.state AND destination='active')) can_reopen,
      t.assignee_id,t.reviewer_id,t.reporter_id,(SELECT name FROM users WHERE id=t.assignee_id) assignee_name,(SELECT count(*) FROM comments WHERE task_id=t.id) comment_count,b.feature,b.title,b.created_at,b.attachment_id FROM tasks t JOIN task_positions pos ON pos.task_id=t.id JOIN bug_reports b ON b.task_id=t.id WHERE t.reporter_id=$actor AND t.project_id=$pid AND t.archived_at IS NULL`;
  const dto = (r) => ({
    id: r.public_id,
    number: r.number,
    state: r.state,
    canReopen: !!r.can_reopen,
    assigneeName: r.assignee_name,
    commentCount: r.comment_count,
    version: r.version,
    autoCloseAt: r.auto_close_at,
    feature: r.feature,
    title: r.title,
    createdAt: r.created_at,
    hasAttachment: r.attachment_id !== null,
  });
  if (op === "myBugReports")
    return page(reports, "t.id", { pid: p.id }, dto, "desc");
  const ownReport = () =>
    one(reports + " AND t.public_id=$id", {
      pid: p.id,
      id: params.report,
    });
  if (op === "reopenBug") {
    const report = ownReport();
    if (body.expectedVersion !== report.version) fail(409, "STALE_VERSION");
    if (!report.can_reopen) fail(409, "INVALID_TRANSITION");
    const reason = body.reason.trim();
    if (!reason) fail(400, "REASON_REQUIRED");
    moveTask(
      db,
      report,
      { state: "active", reason },
      "transition",
      null,
      false,
      now,
      ["active"],
    );
    sql(
      "INSERT INTO comments(public_id,task_id,author_id,body,created_at) VALUES(?,?,?,?,?)",
    ).run(randomUUID(), report.id, actor.id, reason, now);
    event({ ...report, state: "active" }, [p.owner_id]);
    audit(report.public_id);
    return dto(ownReport());
  }
  if (op === "bugComments" || op === "commentOnBug") {
    const report = ownReport();
    const select =
      "SELECT c.id,c.public_id,c.body,c.created_at,u.public_id author,u.name,parent.public_id parent FROM comments c JOIN users u ON u.id=c.author_id LEFT JOIN comments parent ON parent.id=c.parent_id WHERE c.task_id=$tid";
    const format = (r) => ({
      id: r.public_id,
      authorId: r.author,
      authorName: r.name,
      createdAt: r.created_at,
      parentId: r.parent,
      body: r.body,
    });
    if (op === "bugComments")
      return page(select, "c.id", { tid: report.id }, format);
    if (!body.body.trim()) fail(400, "INVALID_REQUEST");
    const digest = hash(
      JSON.stringify([report.public_id, body.body, body.parentId]),
    );
    const previous =
      key &&
      sql(
        "SELECT target,digest FROM idempotency_keys WHERE actor_id=? AND operation=? AND key=? AND expires_at>?",
      ).get(actor.id, op, key, now);
    if (previous && previous.digest !== digest) fail(409, "KEY_REUSED");
    const id = previous?.target ?? randomUUID();
    if (!previous) {
      const parent = body.parentId
        ? one(
            "SELECT id,author_id FROM comments WHERE task_id=$tid AND public_id=$id",
            { tid: report.id, id: body.parentId },
          )
        : null;
      sql(
        "INSERT INTO comments(public_id,task_id,author_id,parent_id,body,created_at) VALUES(?,?,?,?,?,?)",
      ).run(id, report.id, actor.id, parent?.id ?? null, body.body, now);
      event(report, [p.owner_id, parent?.author_id]);
      audit(id);
      if (key)
        sql(
          "INSERT OR REPLACE INTO idempotency_keys(actor_id,operation,key,digest,target,expires_at) VALUES(?,?,?,?,?,?)",
        ).run(actor.id, op, key, digest, id, now + 86400000);
    }
    return format(one(select + " AND c.public_id=$id", { tid: report.id, id }));
  }
  if (op !== "reportBug" || !key) fail(400, "INVALID_KEY");
  const digest = hash(
    JSON.stringify([
      params.project,
      body.feature,
      body.title,
      body.description,
      file?.sourceDigest,
      file?.contentType,
    ]),
  );
  const prior = sql(
    "SELECT target,digest FROM idempotency_keys WHERE actor_id=? AND operation=? AND key=? AND expires_at>?",
  ).get(actor.id, op, key, now);
  if (prior) {
    if (prior.digest !== digest) fail(409, "KEY_REUSED");
    return {
      report: dto(
        one(reports + " AND t.public_id=$id", { pid: p.id, id: prior.target }),
      ),
      replayed: true,
    };
  }
  if (file) checkStorage(sql, actor.id, file.size);
  const number = sql(
    "UPDATE projects SET next_number=next_number+1 WHERE id=? RETURNING next_number-1 AS n",
  ).get(p.id).n;
  const id = randomUUID();
  const tid = sql(
    "INSERT INTO tasks(public_id,project_id,number,title,description,type,reporter_id,assignee_id,review_required,updated_at) VALUES(?,?,?,?,?,'bug',?,?,0,?)",
  ).run(
    id,
    p.id,
    number,
    body.title,
    "Feature: " + body.feature + "\n\n" + body.description,
    actor.id,
    actor.id,
    now,
  ).lastInsertRowid;
  const attachment = file
    ? sql(
        "INSERT INTO attachments(public_id,task_id,uploaded_by,object_key,original_name,size_bytes,sha256,created_at,content_type) VALUES(?,?,?,?,?,?,?,?,?)",
      ).run(
        randomUUID(),
        tid,
        actor.id,
        file.key,
        file.name,
        file.size,
        file.digest,
        now,
        file.contentType,
      ).lastInsertRowid
    : null;
  sql(
    "INSERT INTO bug_reports(task_id,feature,title,created_at,attachment_id) VALUES(?,?,?,?,?)",
  ).run(tid, body.feature, body.title, now, attachment);
  event({ id: tid, state: "backlog", reporter_id: actor.id }, [p.owner_id]);
  audit(id);
  sql(
    "INSERT OR REPLACE INTO idempotency_keys(actor_id,operation,key,digest,target,expires_at) VALUES(?,?,?,?,?,?)",
  ).run(actor.id, op, key, digest, id, now + 86400000);
  return {
    report: dto(one(reports + " AND t.public_id=$id", { pid: p.id, id })),
  };
}

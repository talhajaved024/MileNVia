import { randomUUID } from "node:crypto";
import { fail, hash } from "./security.ts";
import { checkStorage } from "./resources.mjs";

// Called inside the domain writer transaction for submissions, including replays.
export function bugWorkspace({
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
  const reports =
    "SELECT t.id,t.public_id,t.number,t.state,b.feature,b.title,b.created_at,b.attachment_id FROM tasks t JOIN bug_reports b ON b.task_id=t.id WHERE t.reporter_id=$actor AND t.project_id=$pid AND t.archived_at IS NULL";
  const dto = (r) => ({
    id: r.public_id,
    number: r.number,
    state: r.state,
    feature: r.feature,
    title: r.title,
    createdAt: r.created_at,
    hasAttachment: r.attachment_id !== null,
  });
  if (op === "myBugReports")
    return page(reports, "t.id", { pid: p.id }, dto, "desc");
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
    "INSERT INTO tasks(public_id,project_id,number,title,description,type,reporter_id,updated_at) VALUES(?,?,?,?,?,'bug',?,?)",
  ).run(
    id,
    p.id,
    number,
    body.title,
    "Feature: " + body.feature + "\n\n" + body.description,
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

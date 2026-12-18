import { randomUUID } from "node:crypto";
import { fail } from "./security.ts";
export function readFlow(db, pid) {
  const columns = db
    .prepare(
      'SELECT public_id id,name,category,sort_order AS "order" FROM workflow_statuses WHERE project_id=? ORDER BY sort_order,id',
    )
    .all(pid);
  const transitions = db
    .prepare(
      'SELECT a.public_id AS "from",b.public_id AS "to" FROM workflow_transitions x JOIN workflow_statuses a ON a.id=x.from_id JOIN workflow_statuses b ON b.id=x.to_id WHERE x.project_id=? ORDER BY a.id,b.id',
    )
    .all(pid);
  return {
    columns,
    transitions,
    version: db.prepare("SELECT version FROM projects WHERE id=?").get(pid)
      .version,
  };
}
export function configureFlow(db, p, body) {
  // Existing column categories preserve the meaning of historical task states.
  for (const col of body.columns) {
    if (col.id) {
      if (
        !db
          .prepare(
            "UPDATE workflow_statuses SET name=?,sort_order=? WHERE project_id=? AND public_id=? AND category=?",
          )
          .run(col.name, col.order, p.id, col.id, col.category).changes
      )
        fail(409, "COLUMN_MISMATCH");
    } else
      db.prepare(
        "INSERT INTO workflow_statuses(project_id,public_id,name,category,sort_order) VALUES(?,?,?,?,?)",
      ).run(p.id, randomUUID(), col.name, col.category, col.order);
  }
  const columns = db
    .prepare(
      "SELECT id,name,public_id FROM workflow_statuses WHERE project_id=?",
    )
    .all(p.id);
  if (columns.length > 32) fail(409, "COLUMN_LIMIT");
  db.prepare("DELETE FROM workflow_transitions WHERE project_id=?").run(p.id);
  for (const edge of body.transitions) {
    const find = (k) =>
      columns.find((col) => col.public_id === k || col.name === k)?.id;
    const from = find(edge.from),
      to = find(edge.to);
    if (!from || !to || from === to) fail(400, "INVALID_EDGE");
    db.prepare("INSERT INTO workflow_transitions VALUES(?,?,?)").run(
      p.id,
      from,
      to,
    );
  }
  db.prepare(
    "UPDATE projects SET version=version+1,updated_at=? WHERE id=?",
  ).run(Date.now(), p.id);
  return readFlow(db, p.id);
}
export function moveTask(db, t, body, op, review, manage, now, bugStates) {
  const column =
    op === "move"
      ? db
          .prepare(
            "SELECT id,category FROM workflow_statuses WHERE project_id=? AND public_id=?",
          )
          .get(t.project_id, body.columnId)
      : db
          .prepare(
            "SELECT id,category FROM workflow_statuses WHERE project_id=? AND category=? ORDER BY sort_order,id LIMIT 1",
          )
          .get(t.project_id, body.state);
  if (!column) fail(404, "NOT_FOUND");
  const next = column.category;
  if (column.id !== t.status_id && bugStates) {
    if (next !== t.state && !bugStates.includes(next))
      fail(409, "INVALID_TRANSITION");
    if (
      next === "active" &&
      ["review", "done"].includes(t.state) &&
      !body.reason?.trim()
    )
      fail(400, "REASON_REQUIRED");
  } else if (column.id !== t.status_id) {
    if (
      !db
        .prepare(
          "SELECT 1 FROM workflow_transitions WHERE project_id=? AND from_id=? AND to_id=?",
        )
        .get(t.project_id, t.status_id, column.id)
    )
      fail(409, "INVALID_TRANSITION");
    if (
      (next === "cancelled" && !manage) ||
      (next === "done" && t.review_required && !review(t)) ||
      (t.state === "review" && !review(t)) ||
      (["done", "cancelled"].includes(t.state) && !review(t))
    )
      fail(403, "FORBIDDEN");
    if (next === "done" && t.review_required && t.state !== "review")
      fail(409, "REVIEW_REQUIRED");
    if (
      ((t.state === "review" && next === "active") ||
        ["done", "cancelled"].includes(t.state)) &&
      !body.reason?.trim()
    )
      fail(400, "REASON_REQUIRED");
    if (next === "review" && t.review_required && t.reviewer_id === null)
      fail(409, "REVIEWER_REQUIRED");
  }
  function bounds() {
    if (!body.beforeId) {
      const max =
        db
          .prepare(
            "SELECT max(rank) val FROM task_positions WHERE project_id=? AND status_id=?",
          )
          .get(t.project_id, column.id).val ?? 0;
      return [max, max + 2048];
    }
    const before = db
      .prepare(
        "SELECT pos.rank FROM task_positions pos JOIN tasks x ON x.id=pos.task_id WHERE pos.project_id=? AND pos.status_id=? AND x.public_id=? AND x.id<>? AND x.archived_at IS NULL",
      )
      .get(t.project_id, column.id, body.beforeId, t.id);
    if (!before) fail(404, "NOT_FOUND");
    const prev =
      db
        .prepare(
          "SELECT max(rank) val FROM task_positions WHERE project_id=? AND status_id=? AND rank<? AND task_id<>?",
        )
        .get(t.project_id, column.id, before.rank, t.id).val ?? 0;
    return [prev, before.rank];
  }
  let [low, high] = bounds();
  if (high - low < 2) {
    db.prepare(
      "WITH ranked AS MATERIALIZED (SELECT task_id,row_number() OVER(ORDER BY rank,task_id)*1024 r FROM task_positions WHERE project_id=? AND status_id=?) UPDATE task_positions SET rank=(SELECT r FROM ranked WHERE ranked.task_id=task_positions.task_id) WHERE task_id IN(SELECT task_id FROM ranked)",
    ).run(t.project_id, column.id);
    db.prepare(
      "UPDATE tasks SET version=version+1,updated_at=? WHERE id IN(SELECT task_id FROM task_positions WHERE project_id=? AND status_id=?) AND id<>?",
    ).run(now, t.project_id, column.id, t.id);
    [low, high] = bounds();
  }
  db.prepare(
    "UPDATE task_positions SET rank=?,status_id=? WHERE task_id=?",
  ).run(Math.floor((low + high) / 2), column.id, t.id);
  db.prepare(
    "UPDATE tasks SET version=version+1,updated_at=?,state=?,auto_close_at=? WHERE id=?",
  ).run(
    now,
    next,
    bugStates && next === "review"
      ? t.state === "review"
        ? t.auto_close_at
        : now + 86400000
      : null,
    t.id,
  );
}

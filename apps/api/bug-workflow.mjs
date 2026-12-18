import { randomUUID } from "node:crypto";
import { transaction } from "./database.ts";
import { moveTask } from "./workflow.mjs";

export function bugDestinations(task, canReview) {
  // A pre-migration In Review task has no resolution deadline and still needs ordinary review.
  if (task.state === "review" && task.auto_close_at === null && !canReview)
    return [];
  return (task.destinations ?? "")
    .split(",")
    .filter(Boolean)
    .filter(
      (state) => state !== "review" || !task.review_required || canReview,
    );
}

export function closeDueBugs(db, now = Date.now()) {
  return transaction(db, () => {
    const due = db
      .prepare(
        `SELECT t.id,t.public_id,t.project_id,t.state,t.type,pos.status_id
       FROM tasks t JOIN projects p ON p.id=t.project_id JOIN task_positions pos ON pos.task_id=t.id
       WHERE t.auto_close_at<=? AND t.archived_at IS NULL AND p.archived=0
       AND t.type='bug' AND t.state='review' ORDER BY t.auto_close_at,t.id LIMIT 100`,
      )
      .all(now);
    for (const task of due) {
      moveTask(db, task, { state: "done" }, "transition", null, false, now, [
        "done",
      ]);
      const event = db
        .prepare(
          "INSERT INTO task_events(task_id,event_type,state,occurred_at) VALUES(?,'autoCloseBug','done',?)",
        )
        .run(task.id, now).lastInsertRowid;
      db.prepare(
        `INSERT OR IGNORE INTO notifications(recipient_id,event_id)
         SELECT user_id,? FROM task_watchers WHERE task_id=?
         UNION SELECT assignee_id,? FROM tasks WHERE id=? AND assignee_id IS NOT NULL
         UNION SELECT reviewer_id,? FROM tasks WHERE id=? AND reviewer_id IS NOT NULL
         UNION SELECT reporter_id,? FROM tasks WHERE id=?`,
      ).run(event, task.id, event, task.id, event, task.id, event, task.id);
      db.prepare(
        "INSERT INTO audit_logs(action,target,request_id,occurred_at) VALUES('autoCloseBug',?,?,?)",
      ).run(task.public_id, randomUUID(), now);
    }
    return due.length;
  });
}

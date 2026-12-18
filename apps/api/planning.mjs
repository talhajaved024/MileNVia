import { mayAssign, mayManage } from "./policy.ts";
import { randomUUID } from "node:crypto";
import { fail } from "./security.ts";
export function planning(c) {
  const {
    op,
    p,
    t,
    params,
    body,
    actor,
    ceo,
    manager,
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
  } = c;
  const pid = p?.id ?? t?.project_id,
    manage = ceo || manager || c.lead;
  const sprintSql =
    "SELECT id,public_id,name,goal,state,starts_on,ends_on,version FROM sprints WHERE project_id=$pid";
  const milestoneSql =
    "SELECT id,public_id,title,due_date,version FROM milestones WHERE project_id=$pid";
  const labelSql =
    "SELECT l.id,l.public_id,l.name,l.color FROM labels l WHERE l.project_id=$pid";
  const checkSql =
    "SELECT id,public_id,text,checked,version FROM checklist_items WHERE task_id=$tid";
  const timeSql =
    "SELECT e.id,e.public_id,u.public_id AS user,e.started_at,e.ended_at,e.duration_minutes FROM time_entries e JOIN users u ON u.id=e.user_id WHERE task_id=$tid";
  const sprintDto = (r) => ({
    id: r.public_id,
    name: r.name,
    goal: r.goal,
    state: r.state,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    version: r.version,
  });
  const milestoneDto = (r) => ({
    id: r.public_id,
    title: r.title,
    dueDate: r.due_date,
    version: r.version,
  });
  const labelDto = (r) => ({ id: r.public_id, name: r.name, color: r.color });
  const checkDto = (r) => ({
    id: r.public_id,
    text: r.text,
    version: r.version,
    checked: !!r.checked,
  });
  const timeDto = (r) => ({
    id: r.public_id,
    userId: r.user,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    minutes: r.duration_minutes,
  });
  const sprint = (id) => one(sprintSql + " AND public_id=$id", { pid, id });
  if (p && trainee) fail(403, "FORBIDDEN");
  switch (op) {
    case "sprints":
      return page(sprintSql, "id", { pid }, sprintDto);
    case "milestones":
      return page(milestoneSql, "id", { pid }, milestoneDto);
    case "labels":
      return page(labelSql, "l.id", { pid }, labelDto);
    case "checklist":
      return page(checkSql, "id", { tid: t.id }, checkDto);
    case "timeEntries":
      return page(
        timeSql + (!manage && !senior ? " AND e.user_id=$actor" : ""),
        "e.id",
        { tid: t.id },
        timeDto,
      );
    case "taskLabels":
      return page(
        labelSql +
          " AND EXISTS(SELECT 1 FROM task_labels tl WHERE tl.label_id=l.id AND tl.task_id=$tid)",
        "l.id",
        { pid, tid: t.id },
        labelDto,
      );
    case "dependencies":
      return page(
        selectTask +
          " AND t.id IN(SELECT depends_on_id FROM task_dependencies WHERE task_id=$tid)",
        "t.id",
        { tid: t.id },
        taskDto,
      );
    case "history":
      return page(
        "SELECT e.id,e.public_id,e.event_type,e.state,e.occurred_at,u.public_id actor FROM task_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.task_id=$tid",
        "e.id",
        { tid: t.id },
        (r) => ({
          id: r.public_id,
          type: r.event_type,
          state: r.state,
          occurredAt: r.occurred_at,
          actorId: r.actor,
        }),
      );
  }
  if (p?.archived || t?.archived) fail(409, "ARCHIVED");
  return transaction(db, () => {
    const id = randomUUID();
    let result;
    if (
      op === "createSprint" ||
      op === "createMilestone" ||
      op === "createLabel"
    ) {
      if (!manage) fail(403, "FORBIDDEN");
      if (op === "createSprint") {
        if (
          body.startsOn > body.endsOn ||
          Date.parse(body.endsOn) - Date.parse(body.startsOn) > 365 * 86400000
        )
          fail(400, "INVALID_INTERVAL");
        sql(
          "INSERT INTO sprints(public_id,project_id,name,goal,starts_on,ends_on,updated_at) VALUES(?,?,?,?,?,?,?)",
        ).run(id, pid, body.name, body.goal, body.startsOn, body.endsOn, now);
        result = sprintDto(sprint(id));
      } else if (op === "createMilestone") {
        sql(
          "INSERT INTO milestones(public_id,project_id,title,due_date,updated_at) VALUES(?,?,?,?,?)",
        ).run(id, pid, body.title, body.dueDate, now);
        result = milestoneDto(
          one(milestoneSql + " AND public_id=$id", { pid, id }),
        );
      } else {
        sql(
          "INSERT INTO labels(public_id,project_id,name,color) VALUES(?,?,?,?)",
        ).run(id, pid, body.name, body.color);
        result = labelDto(one(labelSql + " AND public_id=$id", { pid, id }));
      }
    } else if (op === "startSprint" || op === "closeSprint") {
      if (!manage) fail(403, "FORBIDDEN");
      const s = sprint(params.sprint),
        start = op === "startSprint";
      current(s);
      if (s.state !== (start ? "planned" : "active"))
        fail(409, "INVALID_TRANSITION");
      if (start) {
        sql(
          "INSERT INTO sprint_task_snapshots SELECT pl.project_id,pl.sprint_id,t.id,pl.estimate_minutes,t.state,NULL,? FROM task_plans pl JOIN tasks t ON t.id=pl.task_id WHERE pl.sprint_id=? AND t.archived_at IS NULL",
        ).run(now, s.id);
      } else {
        const dest = body.carryTo ? sprint(body.carryTo) : null;
        if (dest && dest.state !== "planned") fail(409, "INVALID_DESTINATION");
        sql(
          "UPDATE sprint_task_snapshots SET final_state=(SELECT state FROM tasks WHERE tasks.id=task_id) WHERE sprint_id=?",
        ).run(s.id);
        sql(
          "UPDATE tasks SET version=version+1,updated_at=? WHERE id IN(SELECT task_id FROM task_plans WHERE sprint_id=?) AND state NOT IN ('done','cancelled')",
        ).run(now, s.id);
        sql(
          "UPDATE task_plans SET sprint_id=? WHERE sprint_id=? AND task_id IN(SELECT id FROM tasks WHERE project_id=? AND state NOT IN ('done','cancelled'))",
        ).run(dest?.id ?? null, s.id, pid);
      }
      const state = start ? "active" : "closed";
      sql(
        "UPDATE sprints SET state=?,version=version+1,updated_at=? WHERE id=?",
      ).run(state, now, s.id);
      sql(
        "INSERT INTO sprint_events(sprint_id,actor_id,state,created_at) VALUES(?,?,?,?)",
      ).run(s.id, actor.id, state, now);
      result = sprintDto(sprint(params.sprint));
    } else if (op === "watch") {
      if (body.watching)
        sql("INSERT OR IGNORE INTO task_watchers VALUES(?,?)").run(
          t.id,
          actor.id,
        );
      else
        sql("DELETE FROM task_watchers WHERE task_id=? AND user_id=?").run(
          t.id,
          actor.id,
        );
      audit(t.public_id);
      return { watching: body.watching };
    } else {
      if (!work(t)) fail(403, "FORBIDDEN");
      if (op === "addChecklistItem") {
        sql(
          "INSERT INTO checklist_items(public_id,task_id,text,updated_at) VALUES(?,?,?,?)",
        ).run(id, t.id, body.text, now);
        result = checkDto(
          one(checkSql + " AND public_id=$id", { tid: t.id, id }),
        );
      } else if (op === "checkItem") {
        const item = one(checkSql + " AND public_id=$id", {
          tid: t.id,
          id: params.item,
        });
        current(item);
        sql(
          "UPDATE checklist_items SET checked=?,version=version+1,updated_at=? WHERE id=?",
        ).run(Number(body.checked), now, item.id);
        result = checkDto(
          one(checkSql + " AND public_id=$id", { tid: t.id, id: params.item }),
        );
      } else if (op === "logTime") {
        const duration = body.endedAt - body.startedAt;
        if (duration < 60000 || duration > 86400000 || body.endedAt > now)
          fail(400, "INVALID_INTERVAL");
        sql(
          "INSERT INTO time_entries(public_id,task_id,user_id,started_at,ended_at,duration_minutes) VALUES(?,?,?,?,?,?)",
        ).run(
          id,
          t.id,
          actor.id,
          body.startedAt,
          body.endedAt,
          Math.floor(duration / 60000),
        );
        result = timeDto(
          one(timeSql + " AND e.public_id=$id", { tid: t.id, id }),
        );
      } else {
        if (!manage && !senior) fail(403, "FORBIDDEN");
        if (!mayAssign(actor, t)) fail(403, "FORBIDDEN");
        current(t);
        if (op === "archiveTask") {
          if (sql("SELECT 1 FROM active_timers WHERE task_id=?").get(t.id))
            fail(409, "TIMER_ACTIVE");
          if (!manage) fail(403, "FORBIDDEN");
          sql(
            "UPDATE tasks SET archived_at=?,version=version+1,updated_at=? WHERE id=?",
          ).run(now, now, t.id);
          event(t);
          audit(t.public_id);
          return { ok: true };
        }
        if (op === "planTask") {
          let assignee = t.assignee_id,
            reviewer = t.reviewer_id;
          if (
            "assigneeId" in body &&
            body.assigneeId !== t.assignee &&
            sql(
              "SELECT 1 FROM active_timers WHERE task_id=? AND user_id=?",
            ).get(t.id, t.assignee_id)
          )
            fail(409, "TIMER_ACTIVE");
          // While a task waits for review its assignee is fixed: handing it to someone else would let the person
          // who did the work (or a reviewer who names themselves) approve it. Reviewers may still be replaced.
          if (
            t.state === "review" &&
            "assigneeId" in body &&
            (body.assigneeId ?? null) !== (t.assignee ?? null)
          )
            fail(409, "TASK_IN_REVIEW");
          if ("assigneeId" in body && body.assigneeId !== t.assignee) {
            const m = body.assigneeId
              ? member({ id: pid }, body.assigneeId)
              : null;
            if (c.lead && m && mayManage(m.role)) fail(403, "FORBIDDEN");
            if (
              senior &&
              m &&
              m.id !== actor.id &&
              !["junior", "trainee"].includes(m.role)
            )
              fail(403, "FORBIDDEN");
            assignee = m?.id ?? null;
          }
          if ("reviewerId" in body) {
            const m = body.reviewerId
              ? member({ id: pid }, body.reviewerId)
              : null;
            if (
              m &&
              !["ceo", "manager", "team_lead", "senior"].includes(m.role)
            )
              fail(400, "INVALID_REVIEWER");
            reviewer = m?.id ?? null;
          }
          if (
            (assignee !== null && reviewer === assignee) ||
            (t.state === "review" && !t.auto_close_at && reviewer === null)
          )
            fail(409, "INVALID_REVIEWER");
          sql("UPDATE tasks SET assignee_id=?,reviewer_id=? WHERE id=?").run(
            assignee,
            reviewer,
            t.id,
          );
          sql(
            "INSERT OR IGNORE INTO task_plans(task_id,project_id) VALUES(?,?)",
          ).run(t.id, pid);
          const plan = sql(
            "SELECT sprint_id,milestone_id,parent_id,due_date,priority,estimate_minutes FROM task_plans WHERE task_id=?",
          ).get(t.id);
          if (body.dueDate && t.start_date && body.dueDate < t.start_date)
            fail(400, "INVALID_INTERVAL");
          if ("sprintId" in body) {
            const next = body.sprintId ? sprint(body.sprintId) : null;
            if (
              next &&
              (next.state === "closed" || (senior && next.state !== "planned"))
            )
              fail(409, "SPRINT_STATE");
            if (
              senior &&
              plan.sprint_id &&
              sql("SELECT state FROM sprints WHERE id=?").get(plan.sprint_id)
                .state !== "planned"
            )
              fail(403, "FORBIDDEN");
            plan.sprint_id = next?.id ?? null;
          }
          if ("milestoneId" in body)
            plan.milestone_id = body.milestoneId
              ? one(milestoneSql + " AND public_id=$id", {
                  pid,
                  id: body.milestoneId,
                }).id
              : null;
          if ("parentId" in body) {
            const parent = body.parentId
              ? one(
                  "SELECT id FROM tasks WHERE project_id=$pid AND public_id=$id AND archived_at IS NULL",
                  { pid, id: body.parentId },
                )
              : null;
            if (
              parent &&
              sql(
                "WITH RECURSIVE ancestors(id) AS (VALUES(?) UNION SELECT pl.parent_id FROM task_plans pl JOIN ancestors a ON pl.task_id=a.id WHERE pl.parent_id IS NOT NULL) SELECT 1 FROM ancestors WHERE id=?",
              ).get(parent.id, t.id)
            )
              fail(409, "PARENT_CYCLE");
            plan.parent_id = parent?.id ?? null;
          }
          sql(
            "UPDATE task_plans SET sprint_id=?,milestone_id=?,parent_id=?,due_date=?,priority=?,estimate_minutes=? WHERE task_id=?",
          ).run(
            plan.sprint_id,
            plan.milestone_id,
            plan.parent_id,
            "dueDate" in body ? body.dueDate : plan.due_date,
            body.priority ?? plan.priority,
            body.estimateMinutes ?? plan.estimate_minutes,
            t.id,
          );
        } else if (op === "tagTask") {
          const label = one(labelSql + " AND public_id=$id", {
            pid,
            id: body.labelId,
          });
          sql("INSERT INTO task_labels VALUES(?,?,?)").run(pid, t.id, label.id);
        } else if (op === "addDependency") {
          const dep = one(
            "SELECT id FROM tasks WHERE project_id=$pid AND public_id=$id AND archived_at IS NULL",
            { pid, id: body.dependsOnId },
          );
          if (
            sql(
              "WITH RECURSIVE chain(id) AS(VALUES(?) UNION SELECT d.depends_on_id FROM task_dependencies d JOIN chain c ON d.task_id=c.id) SELECT 1 FROM chain WHERE id=?",
            ).get(dep.id, t.id)
          )
            fail(409, "DEPENDENCY_CYCLE");
          sql("INSERT INTO task_dependencies VALUES(?,?,?)").run(
            pid,
            t.id,
            dep.id,
          );
        } else fail(404, "NOT_FOUND");
        sql("UPDATE tasks SET version=version+1,updated_at=? WHERE id=?").run(
          now,
          t.id,
        );
        result = taskDto(task(t.public_id));
      }
      event(t);
    }
    audit(result.id);
    return result;
  });
}

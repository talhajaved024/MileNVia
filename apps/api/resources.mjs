import { randomUUID } from "node:crypto";
import { fail } from "./security.ts";
export function extras(c) {
  const {
    op,
    p,
    t,
    sql,
    one,
    page,
    actor,
    now,
    ceo,
    senior,
    manager,
    ctx,
    query,
    params,
    project,
    audit,
    event,
    transaction,
    db,
    taskScope,
    work,
    hasProject,
    bindings,
  } = c;
  const att =
    "SELECT a.id,a.public_id,a.original_name,a.size_bytes,a.sha256,a.content_type,a.object_key FROM attachments a WHERE a.task_id=$tid";
  const attachment = (r) => ({
    id: r.public_id,
    name: r.original_name,
    size: r.size_bytes,
    sha256: r.sha256,
    contentType: r.content_type,
    scanState: "clean",
  });
  if (op === "attachments") return page(att, "a.id", { tid: t.id }, attachment);
  if (op === "download") {
    const row = one(att + " AND a.public_id=$id", {
      tid: t.id,
      id: params.attachment,
    });
    return { ...attachment(row), key: row.object_key };
  }
  if (op === "upload") {
    if (t.archived) fail(409, "ARCHIVED");
    // Attaching files is task work: the same people who may edit the task (canEdit).
    if (!work(t)) fail(403, "FORBIDDEN");
    return transaction(db, () => {
      const { key, name, size, digest } = ctx.file;
      checkStorage(sql, actor.id, size);
      const id = randomUUID();
      sql(
        "INSERT INTO attachments(public_id,task_id,uploaded_by,object_key,original_name,size_bytes,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ).run(id, t.id, actor.id, key, name, size, digest, now);
      event(t);
      audit(id);
      return attachment(one(att + " AND a.public_id=$id", { tid: t.id, id }));
    });
  }
  if (op === "events") {
    const q =
      "SELECT o.id,t.public_id task FROM outbox o JOIN task_events e ON e.id=o.event_id JOIN tasks t ON t.id=e.task_id JOIN projects p ON p.id=t.project_id WHERE o.id>$after AND t.archived_at IS NULL AND " +
      hasProject +
      taskScope +
      " ORDER BY o.id LIMIT 50";
    return sql(q).all(bindings(q, { after: ctx.after }));
  }
  if (["backup", "exportCsv"].includes(op)) {
    if (op === "backup" && !ceo) fail(403, "FORBIDDEN");
    return transaction(db, () => {
      const open = sql(
        "SELECT count(*) FILTER(WHERE state IN('queued','running') AND type='csv') queued,count(*) FILTER(WHERE requester_id=? AND type='csv' AND expires_at>?) mine,count(*) FILTER(WHERE type='backup' AND (state IN('queued','running') OR created_at>?)) backups FROM jobs",
      ).get(actor.id, now, now - 600000);
      // Exports share 10 queue slots, and each person keeps at most 20 unexpired results (each lives one hour),
      // so one account cannot fill the disk. Backups have their own lane: one at a time, at most one per 10 minutes.
      if (
        op === "backup"
          ? open.backups > 0
          : open.queued >= 10 || open.mine >= 20
      )
        fail(429, "JOB_LIMIT");
      const id = randomUUID(),
        type = op === "backup" ? "backup" : "csv";
      sql(
        "INSERT INTO jobs(public_id,requester_id,project_id,type,created_at,updated_at,expires_at,visibility_version) VALUES(?,?,?,?,?,?,?,coalesce((SELECT version FROM project_visibility WHERE project_id=?),0))",
      ).run(
        id,
        actor.id,
        p?.id ?? null,
        type,
        now,
        now,
        now + 3600000,
        p?.id ?? null,
      );
      audit(id);
      return { id, type, state: "queued", expiresAt: now + 3600000 };
    });
  }
  if (op === "job" || op === "jobResult") {
    const j = one(
      "SELECT j.public_id,j.type,j.state,j.expires_at,j.visibility_version,j.project_id,p.public_id project FROM jobs j LEFT JOIN projects p ON p.id=j.project_id WHERE j.requester_id=$actor AND j.public_id=$id AND expires_at>$now",
      { id: params.job, now },
    );
    if (j.project) project(j.project);
    else if (!ceo) fail(404, "NOT_FOUND");
    if (op === "jobResult") {
      if (j.type !== "csv") fail(403, "FORBIDDEN");
      if (
        j.state !== "done" ||
        j.visibility_version !==
          sql("SELECT version FROM project_visibility WHERE project_id=?").get(
            j.project_id,
          ).version
      )
        fail(409, "EXPORT_EXPIRED");
    }
    return {
      id: j.public_id,
      type: j.type,
      state: j.state,
      expiresAt: j.expires_at,
    };
  }
  const own =
    !ceo && !manager && !c.lead && !senior ? " AND t.assignee_id=$actor" : "";
  if (op === "metrics") {
    const end = query.to ?? new Date(now).toISOString().slice(0, 10),
      start =
        query.from ??
        new Date(Date.parse(end) - 29 * 86400000).toISOString().slice(0, 10);
    if (Date.parse(end) - Date.parse(start) > 365 * 86400000 || start > end)
      fail(400, "INVALID_INTERVAL");
    const base =
      " FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN task_plans pl ON pl.task_id=t.id WHERE t.archived_at IS NULL AND t.project_id=$pid" +
      own;
    function rows(q, more = {}) {
      return sql(q).all(bindings(q, { pid: p.id, ...more }));
    }
    const counts = rows(
      "SELECT count(*) FILTER(WHERE t.state NOT IN('done','cancelled') AND pl.due_date<pm_today(p.timezone)) overdue" +
        base,
    )[0];
    const q =
      "WITH visible AS (SELECT t.id" +
      base +
      "), cycles AS (SELECT v.id,min(e.occurred_at) FILTER(WHERE e.state='active') started,max(e.occurred_at) FILTER(WHERE e.state='done') completed FROM visible v JOIN task_events e ON e.task_id=v.id WHERE e.event_type IN('transition','move','autoCloseBug','reopenBug') GROUP BY v.id) SELECT date(completed/1000,'unixepoch') day,count(*) count,sum((completed-started)/60000.0) minutes,count(started) timed FROM cycles WHERE completed BETWEEN $start AND $end GROUP BY day ORDER BY day";
    const dates = { start: Date.parse(start), end: Date.parse(end) + 86399999 },
      cycles = rows(q, dates);
    const workload = rows(
      "SELECT (SELECT public_id FROM users WHERE id=t.assignee_id) assigneeId,coalesce(sum(pl.estimate_minutes),0) estimateMinutes,count(*) open" +
        base +
        " AND t.state NOT IN('done','cancelled') GROUP BY t.assignee_id",
    );
    const time = rows(
      "SELECT coalesce(sum(e.duration_minutes),0) total FROM time_entries e JOIN tasks t ON t.id=e.task_id WHERE t.project_id=$pid AND t.archived_at IS NULL" +
        (own ? " AND e.user_id=$actor" : "") +
        " AND e.started_at BETWEEN $start AND $end",
      dates,
    )[0].total;
    const timed = cycles.reduce((a, r) => a + r.timed, 0);
    return {
      completed: cycles.reduce((a, r) => a + r.count, 0),
      overdue: counts.overdue,
      timeMinutes: time,
      meanCycleMinutes: timed
        ? cycles.reduce((a, r) => a + r.minutes, 0) / timed
        : null,
      workload,
      throughput: cycles.map(({ day, count }) => ({ day, count })),
    };
  }
  if (op === "burndown") {
    const s = one(
      "SELECT id,starts_on,ends_on FROM sprints WHERE project_id=$pid AND public_id=$id",
      { pid: p.id, id: params.sprint },
    );
    const q =
      "SELECT ss.task_id,ss.baseline_state,ss.estimate_minutes FROM sprint_task_snapshots ss JOIN tasks t ON t.id=ss.task_id WHERE ss.sprint_id=$sid" +
      own;
    const rows = sql(q).all(bindings(q, { sid: s.id })),
      baselineMinutes = rows.reduce((a, r) => a + r.estimate_minutes, 0);
    const events = sql(
      "SELECT ss.task_id,e.state,e.occurred_at FROM sprint_task_snapshots ss JOIN tasks t ON t.id=ss.task_id JOIN task_events e ON e.task_id=t.id WHERE ss.sprint_id=$sid AND e.occurred_at>=ss.captured_at AND e.event_type IN('move','transition','autoCloseBug','reopenBug')" +
        own +
        " ORDER BY e.occurred_at,e.id",
    ).all(bindings(q, { sid: s.id }));
    const state = new Map(
      rows.map((r) => [
        r.task_id,
        {
          open: !["done", "cancelled"].includes(r.baseline_state),
          minutes: r.estimate_minutes,
        },
      ]),
    );
    let remaining = Array.from(state.values()).reduce(
        (a, r) => a + (r.open ? r.minutes : 0),
        0,
      ),
      i = 0;
    const points = [];
    for (
      let day = Date.parse(s.starts_on);
      day <= Math.min(now, Date.parse(s.ends_on));
      day += 86400000
    ) {
      while (i < events.length && events[i].occurred_at < day + 86400000) {
        const e = events[i++],
          r = state.get(e.task_id),
          open = !["done", "cancelled"].includes(e.state);
        remaining += (Number(open) - Number(r.open)) * r.minutes;
        r.open = open;
      }
      points.push({
        day: new Date(day).toISOString().slice(0, 10),
        remainingMinutes: remaining,
      });
    }
    return { baselineMinutes, points };
  }
  fail(404, "NOT_FOUND");
}

export function checkStorage(sql, userId, size) {
  const { bytes: quota, mine } = sql(
    "SELECT coalesce(sum(size_bytes),0) bytes,coalesce(sum(size_bytes) FILTER(WHERE uploaded_by=?),0) mine FROM attachments",
  ).get(userId);
  // 1 GiB in all, and at most a quarter of it per person, so one account cannot fill the store for everyone.
  if (quota + size > 1073741824 || mine + size > 268435456)
    fail(413, "STORAGE_LIMIT");
}

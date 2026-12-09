import { randomUUID } from "node:crypto";
import { taskAnalytics } from "./analytics.mjs";
import { fail } from "./security.ts";

export const isMarketingRole = (role) =>
  role === "marketing_department_manager" ||
  role === "marketing_manager" ||
  role === "marketing_contributor";

const trackerColumns = {
  title: "title",
  description: "description",
  assignedDate: "assigned_date",
  deadline: "deadline",
  progress: "progress",
  status: "status",
  priority: "priority",
  completionDate: "completion_date",
  remarks: "remarks",
  link: "link",
};
const contributorFields = new Set([
  "progress",
  "status",
  "completionDate",
  "remarks",
  "link",
]);

export function marketing({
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
  bindings,
}) {
  const ceo = actor.role === "ceo";
  if (!ceo && !isMarketingRole(actor.role)) fail(403, "FORBIDDEN");
  const oversight = ceo || actor.role === "marketing_department_manager";
  const manager = actor.role === "marketing_manager";
  const manage = oversight || manager;
  const ownedTask =
    "t.id IN (SELECT task_id FROM marketing_task_owners WHERE user_id=$actor)";
  const personalTask = "(t.creator_id=$actor OR " + ownedTask + ")";
  const management = oversight ? "1" : manager ? "b.manager_id=$actor" : "0";
  const brandScope = oversight
    ? "1"
    : "(" +
      management +
      " OR EXISTS(SELECT 1 FROM marketing_tasks t WHERE t.brand_id=b.id AND t.deleted_at IS NULL AND " +
      personalTask +
      "))";
  const taskScope =
    "t.deleted_at IS NULL AND (" +
    management +
    (oversight ? "" : " OR " + personalTask) +
    ")";
  const managesBrand = (row) =>
    oversight || (manager && row.manager_id === actor.id);
  const fullTaskAccess = (row) =>
    managesBrand(row) || row.creator_id === actor.id;
  const brands =
    "SELECT b.id,b.public_id,b.code,b.name,b.manager_id,b.version,u.public_id manager_public,u.name manager_name FROM marketing_brands b JOIN users u ON u.id=b.manager_id WHERE " +
    brandScope;
  const tasks =
    `SELECT t.id,t.creator_id,(SELECT public_id FROM users WHERE id=t.creator_id) creator_public,b.manager_id,t.public_id,t.number,t.version,t.title,t.description,t.assigned_date,t.deadline,t.progress,t.status,t.priority,t.completion_date,t.remarks,t.link, b.public_id brand_public,b.code,u.public_id assigner_public,u.name assigner_name,
    (SELECT json_group_array(json_object('id',owner.public_id,'name',owner.name) ORDER BY owner.id)
     FROM marketing_task_owners o JOIN users owner ON owner.id=o.user_id WHERE o.task_id=t.id) owners
    FROM marketing_tasks t JOIN marketing_brands b ON b.id=t.brand_id LEFT JOIN users u ON u.id=t.assigned_by WHERE ` +
    taskScope;
  const brandDto = (b) => ({
    id: b.public_id,
    name: b.name,
    code: b.code,
    manager: { id: b.manager_public, name: b.manager_name },
    version: b.version,
    canManage: managesBrand(b),
  });
  const taskDto = (t) => ({
    id: t.public_id,
    brandId: t.brand_public,
    taskCode: t.code + "-" + String(t.number).padStart(3, "0"),
    ...Object.fromEntries(
      Object.entries(trackerColumns).map(([key, col]) => [key, t[col]]),
    ),
    assignedBy: t.assigner_public
      ? { id: t.assigner_public, name: t.assigner_name }
      : null,
    owners: JSON.parse(t.owners),
    version: t.version,
    creatorId: t.creator_public,
    canDelete: fullTaskAccess(t),
    canManage: fullTaskAccess(t),
    canUpdateProgress: true,
  });
  const getBrand = (id) => one(brands + " AND b.public_id=$id", { id });
  const getTask = (id) => one(tasks + " AND t.public_id=$id", { id });
  function managerId(id) {
    const user = sql(
      "SELECT id FROM users WHERE active=1 AND role='marketing_manager' AND public_id=?",
    ).get(id);
    if (!user) fail(400, "INVALID_MARKETING_MANAGER");
    return user.id;
  }
  if (op === "marketingAnalytics") {
    const personal = !manage;
    const visible =
      "SELECT t.id,coalesce(t.status,'unspecified') status FROM marketing_tasks t JOIN marketing_brands b ON b.id=t.brand_id WHERE " +
      (personal ? "t.deleted_at IS NULL AND " + ownedTask : taskScope);
    return taskAnalytics({
      visible,
      shared: true,
      personal,
      sql,
      bindings,
      page,
    });
  }
  if (op === "marketingPeople") {
    if (
      (query.purpose === "manager" && !oversight) ||
      (!manage &&
        (!query.forTask || getTask(query.forTask).creator_id !== actor.id))
    )
      fail(403, "FORBIDDEN");
    return page(
      "SELECT id,public_id,name FROM users WHERE active=1 AND role=$role" +
        (query.q ? " AND instr(lower(name),lower($q))>0" : ""),
      "id",
      {
        role:
          query.purpose === "manager"
            ? "marketing_manager"
            : "marketing_contributor",
        ...(query.q ? { q: query.q } : {}),
      },
      (u) => ({ id: u.public_id, name: u.name }),
    );
  }
  if (op === "marketingBrands") return page(brands, "b.id", {}, brandDto);
  if (op === "marketingCreateBrand") {
    if (
      !manage ||
      (!oversight && body.managerId && body.managerId !== actor.public_id)
    )
      fail(403, "FORBIDDEN");
    if (oversight && !body.managerId) fail(400, "INVALID_MARKETING_MANAGER");
    const id = randomUUID();
    sql(
      "INSERT INTO marketing_brands(public_id,code,name,manager_id) VALUES(?,?,?,?)",
    ).run(
      id,
      body.code,
      body.name,
      oversight ? managerId(body.managerId) : actor.id,
    );
    audit(id);
    return brandDto(getBrand(id));
  }
  const b = params.brand ? getBrand(params.brand) : null;
  if (op === "marketingBrand") return brandDto(b);
  if (op === "marketingEditBrand") {
    if (!managesBrand(b) || (body.managerId && !oversight))
      fail(403, "FORBIDDEN");
    current(b);
    sql(
      "UPDATE marketing_brands SET name=?,manager_id=?,version=version+1 WHERE id=?",
    ).run(
      body.name ?? b.name,
      body.managerId ? managerId(body.managerId) : b.manager_id,
      b.id,
    );
    audit(b.public_id);
    return brandDto(getBrand(b.public_id));
  }
  if (op === "marketingTasks")
    return page(tasks + " AND b.id=$brand", "t.id", { brand: b.id }, taskDto);
  const t = params.marketingTask ? getTask(params.marketingTask) : null;
  if (op === "marketingTask") return taskDto(t);
  if (op === "marketingDeleteTask") {
    if (!fullTaskAccess(t)) fail(403, "FORBIDDEN");
    current(t);
    sql(
      "UPDATE marketing_tasks SET deleted_at=?,version=version+1 WHERE id=?",
    ).run(Date.now(), t.id);
    audit(t.public_id);
    return { ok: true };
  }
  if (op === "marketingCreateTask" && !managesBrand(b)) fail(403, "FORBIDDEN");
  if (op !== "marketingEditTask" && op !== "marketingCreateTask")
    fail(404, "NOT_FOUND");
  if (
    t &&
    !fullTaskAccess(t) &&
    Object.keys(body).some(
      (k) => k !== "expectedVersion" && !contributorFields.has(k),
    )
  )
    fail(403, "FORBIDDEN");
  if (t) current(t);
  if (body.link != null) {
    try {
      const url = new URL(body.link);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw Error();
    } catch {
      fail(400, "INVALID_LINK");
    }
  }
  const dateField = (key, column) =>
    Object.hasOwn(body, key) ? body[key] : t?.[column];
  const assignedDate = dateField("assignedDate", "assigned_date");
  if (
    assignedDate &&
    [
      dateField("deadline", "deadline"),
      dateField("completionDate", "completion_date"),
    ].some((date) => date && date < assignedDate)
  )
    fail(400, "INVALID_DATE_RANGE");
  const columns = Object.values(trackerColumns);
  const blank = { description: "", remarks: "" };
  const values = Object.entries(trackerColumns).map(([key, column]) =>
    Object.hasOwn(body, key) ? body[key] : ((t ?? blank)[column] ?? null),
  );
  const id = t?.public_id ?? randomUUID();
  let taskId = t?.id;
  if (t) {
    sql(
      "UPDATE marketing_tasks SET " +
        [...columns.map((c) => c + "=?"), "version=version+1"].join(",") +
        " WHERE id=?",
    ).run(...values, t.id);
  } else {
    const { number } = sql(
      "UPDATE marketing_brands SET next_number=next_number+1 WHERE id=? RETURNING next_number-1 number",
    ).get(b.id);
    taskId = sql(
      "INSERT INTO marketing_tasks(public_id,brand_id,number,creator_id," +
        columns.join(",") +
        ") VALUES(" +
        Array(columns.length + 4)
          .fill("?")
          .join(",") +
        ")",
    ).run(id, b.id, number, actor.id, ...values).lastInsertRowid;
  }
  if (body.ownerIds) {
    const oldOwners = t ? JSON.parse(t.owners).map((u) => u.id) : [];
    const changed =
      oldOwners.length !== body.ownerIds.length ||
      body.ownerIds.some((owner) => !oldOwners.includes(owner));
    if (changed) {
      sql("DELETE FROM marketing_task_owners WHERE task_id=?").run(taskId);
      for (const owner of body.ownerIds) {
        const user = sql(
          "SELECT id FROM users WHERE public_id=? AND role='marketing_contributor' AND active=1",
        ).get(owner);
        if (!user) fail(400, "INVALID_MARKETING_OWNER");
        sql(
          "INSERT INTO marketing_task_owners(task_id,user_id) VALUES(?,?)",
        ).run(taskId, user.id);
      }
      sql("UPDATE marketing_tasks SET assigned_by=? WHERE id=?").run(
        body.ownerIds.length ? actor.id : null,
        taskId,
      );
    }
  }
  if (
    sql(
      "SELECT 1 FROM marketing_tasks t JOIN marketing_task_owners o ON o.task_id=t.id JOIN users u ON u.id=o.user_id WHERE t.id=? AND coalesce(t.status,'') NOT IN ('completed','cancelled') AND (u.active=0 OR u.role<>'marketing_contributor')",
    ).get(taskId)
  )
    fail(409, "REASSIGN_FIRST");
  audit(id);
  return taskDto(getTask(id));
}

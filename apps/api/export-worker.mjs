import { workerData } from "node:worker_threads";
import { open } from "node:fs/promises";
import { database } from "./database.ts";
const { file, job, destination } = workerData;
const db = database(file);
function csv(value) {
  let text = String(value);
  if (/^\s*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
try {
  db.exec("PRAGMA query_only=ON;BEGIN");
  const access = db
    .prepare(
      "SELECT u.role,u.id,p.owner_id,p.team_lead_id,v.version,m.user_id member FROM users u JOIN projects p ON p.id=? JOIN project_visibility v ON v.project_id=p.id LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id AND m.removed_at IS NULL WHERE u.id=? AND u.active=1",
    )
    .get(job.project_id, job.requester_id);
  if (
    !access ||
    access.version !== job.visibility_version ||
    (access.role !== "ceo" &&
      (!access.member ||
        (access.role === "manager" && access.owner_id !== access.id) ||
        (access.role === "team_lead" && access.team_lead_id !== access.id)))
  )
    throw Error("Export authorization changed");
  const own = ["junior", "trainee"].includes(access.role);
  const stmt = db.prepare(
    "SELECT id,number,title,state FROM tasks WHERE project_id=? AND archived_at IS NULL AND id>?" +
      (own ? " AND assignee_id=?" : "") +
      " ORDER BY id LIMIT 250",
  );
  const handle = await open(destination, "wx", 0o600);
  try {
    await handle.writeFile("number,title,state\r\n");
    const deadline = performance.now() + 120000;
    let after = 0;
    while (performance.now() < deadline) {
      const rows = stmt.all(job.project_id, after, ...(own ? [access.id] : []));
      if (!rows.length) break;
      const chunk = rows
        .map(
          (row) =>
            [row.number, row.title, row.state].map(csv).join(",") + "\r\n",
        )
        .join("");
      await handle.writeFile(chunk);
      after = rows.at(-1).id;
    }
    if (performance.now() >= deadline) throw Error("Export deadline exceeded");
    await handle.sync();
  } finally {
    await handle.close();
  }
} finally {
  db.close();
}

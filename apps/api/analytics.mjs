// visible yields one row per authorized task. shared tasks count once in totals
// and once per visible owner in the per-person breakdown.
export function taskAnalytics({
  visible,
  shared,
  personal,
  sql,
  bindings,
  page,
}) {
  const scope = "WITH visible AS (" + visible + ") ";
  const owners = shared
    ? "SELECT v.id,v.status,o.user_id FROM visible v JOIN marketing_task_owners o ON o.task_id=v.id"
    : "SELECT id,status,assignee_id user_id FROM visible WHERE assignee_id IS NOT NULL";
  const unassigned = shared
    ? "NOT EXISTS(SELECT 1 FROM marketing_task_owners o WHERE o.task_id=v.id)"
    : "v.assignee_id IS NULL";
  const totals =
    scope +
    "SELECT status,count(*) count,sum(" +
    unassigned +
    ") unassigned FROM visible v GROUP BY status ORDER BY status";
  const rows = sql(totals).all(bindings(totals));
  const byUser =
    scope +
    ", assignments AS (" +
    owners +
    "), counts AS (SELECT user_id,status,count(*) n FROM assignments " +
    (personal ? "WHERE user_id=$actor " : "") +
    "GROUP BY user_id,status) SELECT u.id,u.name,u.public_id,summary.total,summary.statuses FROM (SELECT user_id,sum(n) total,json_group_array(json_object('status',status,'count',n) ORDER BY status) statuses FROM counts GROUP BY user_id) summary JOIN users u ON u.id=summary.user_id WHERE 1";
  return {
    ...page(byUser, "u.id", {}, (r) => ({
      userId: r.public_id,
      name: r.name,
      total: r.total,
      byStatus: JSON.parse(r.statuses),
    })),
    byStatus: rows.map(({ status, count }) => ({ status, count })),
    total: rows.reduce((n, r) => n + r.count, 0),
    unassigned: rows.reduce((n, r) => n + r.unassigned, 0),
  };
}

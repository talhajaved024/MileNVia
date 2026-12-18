import { BUG_FILE_MAX_BYTES, TASK_FILE_MAX_BYTES } from "./upload-limits.mjs";

// The catalog contains shared vocabulary only. Project and user records always use scoped APIs.
export function lookups(sql, contract) {
  const groups = Object.create(null);
  const rows = sql(
    "SELECT kind,code,label,domain,metadata,my_work_position FROM lookup_options ORDER BY kind,position",
  ).all();
  for (const { kind, code, label, domain, metadata } of rows) {
    const entries = (groups[kind] ??= []);
    if (kind === "timezones") {
      entries.push(code);
      continue;
    }
    const option = { code, label };
    if (domain) option.domain = domain;
    const meta = JSON.parse(metadata);
    if (kind === "roles")
      Object.assign(option, {
        shortLabel: meta.shortLabel ?? label,
        acceptsSpecialty: meta.acceptsSpecialty,
        canBeReviewer: meta.canBeReviewer,
        canBeAssignee: meta.canBeAssignee,
      });
    if (kind === "domains") option.isDepartment = meta.isDepartment;
    if (meta.extensions) option.extensions = meta.extensions;
    entries.push(option);
  }
  const personal = (kind) =>
    rows
      .filter((row) => row.kind === kind && row.my_work_position !== null)
      .sort((a, b) => a.my_work_position - b.my_work_position)
      .map(({ code, label }) => ({ code, label }));
  groups.myWorkStates = personal("taskStates");
  groups.myWorkSorts = personal("taskSorts");
  const fields =
    contract.paths["/bugs/projects/{project}/reports"].post.requestBody.content[
      "multipart/form-data"
    ].schema.properties;
  const marketing =
    contract.paths["/marketing/brands/{brand}/tasks"].post.requestBody.content[
      "application/json"
    ].schema.properties;
  groups.limits = {
    bugFeature: fields.feature.maxLength,
    bugTitle: fields.title.maxLength,
    bugDescription: fields.description.maxLength,
    bugFileMinBytes: 1,
    bugFileMaxBytes: BUG_FILE_MAX_BYTES,
    taskFileMaxBytes: TASK_FILE_MAX_BYTES,
    marketingOwners: marketing.ownerIds.maxItems,
  };
  return groups;
}

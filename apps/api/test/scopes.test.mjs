import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { build } from "../server.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";
const contract = JSON.parse(
  readFileSync(
    new URL("../../../packages/contracts/openapi.yaml", import.meta.url),
  ),
);
function fixture(s) {
  if (s.$ref)
    return fixture(contract.components.schemas[s.$ref.split("/").pop()]);
  if (s.enum) return s.enum[0];
  if (s.type === "object")
    return Object.fromEntries(
      s.required.map((k) => [k, fixture(s.properties[k])]),
    );
  if (s.type === "array")
    return Array.from({ length: s.minItems ?? 1 }, () => fixture(s.items));
  if (s.type === "integer") return s.minimum ?? 1;
  if (s.type === "boolean") return true;
  if (s.format === "uuid") return randomUUID();
  if (s.format === "date") return "2026-12-08";
  if (s.format === "email") return "fixture@dev.invalid";
  return s.pattern?.includes("#") ? "#aabbcc" : "Example";
}
test("nonmembers have no access to project and task operations; denials leave domain state intact", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-scope-")),
    file = join(dir, "test.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    app = await build({ file, secret: token(), origin });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const headers = {};
  for (const [role, account] of Object.entries(accounts))
    headers[role] = await login(app, account);
  const create = async (path, payload) => {
    const r = await app.inject({
      method: "POST",
      url: "/api/v1" + path,
      payload,
      headers: headers.ceo,
    });
    assert.equal(r.statusCode, 200, r.body);
    return r.json().id;
  };
  const project = await create("/projects", {
    key: "SEC",
    name: "Private project",
  });
  const task = await create("/projects/" + project + "/tasks", {
    title: "Private task",
  });
  const before = db.prepare("SELECT count(*) n FROM audit_logs").get().n;
  let cases = 0;
  for (const [template, methods] of Object.entries(contract.paths)) {
    if (!template.includes("{project}") && !template.includes("{task}"))
      continue;
    const path = template
      .replaceAll("{project}", project)
      .replaceAll("{task}", task)
      .replace(/\{\w+\}/g, randomUUID());
    for (const [method, op] of Object.entries(methods)) {
      const body = op.requestBody?.content["application/json"]?.schema;
      const shared = {
        method,
        url: "/api/v1" + path,
        payload: body ? fixture(body) : undefined,
      };
      for (const role of [
        "manager",
        "team_lead",
        "senior",
        "junior",
        "trainee",
        "bug_reporter",
      ]) {
        const bugOnly = template.startsWith("/bugs/");
        const wrongWorkspace = bugOnly !== (role === "bug_reporter");
        const r = await app.inject({
          ...shared,
          headers:
            op.operationId === "reportBug"
              ? { ...headers[role], "idempotency-key": randomUUID() }
              : headers[role],
        });
        assert.equal(
          r.statusCode,
          wrongWorkspace ? 403 : 404,
          role + " " + op.operationId + " " + r.body,
        );
        assert.equal(
          r.json().error.code,
          wrongWorkspace ? "FORBIDDEN" : "NOT_FOUND",
        );
        cases++;
      }
    }
  }
  let adminCases = 0;
  for (const [template, methods] of Object.entries(contract.paths)) {
    if (
      !template.startsWith("/admin/") &&
      !template.startsWith("/users") &&
      template !== "/dashboard/company"
    )
      continue;
    const path = template.replace("{user}", accounts.ceo.id);
    for (const [method, op] of Object.entries(methods)) {
      const body = op.requestBody?.content["application/json"]?.schema;
      for (const role of [
        "manager",
        "team_lead",
        "senior",
        "junior",
        "trainee",
        "bug_reporter",
      ]) {
        const res = await app.inject({
          method,
          url: "/api/v1" + path,
          headers: headers[role],
          payload: body ? fixture(body) : undefined,
        });
        assert.equal(
          res.statusCode,
          403,
          role + " " + op.operationId + " " + res.body,
        );
        adminCases++;
      }
    }
  }
  t.diagnostic(adminCases + " CEO-only authorization denials");
  assert.equal(db.prepare("SELECT count(*) n FROM audit_logs").get().n, before);
  assert.equal(db.prepare("SELECT count(*) n FROM tasks").get().n, 1);
  t.diagnostic(cases + " authenticated resource-scope denials");
});

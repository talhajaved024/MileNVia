import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { build } from "../server.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";
import { assertSchema, contractResponse } from "./conformance.mjs";

test("authenticated lookup lists follow SQLite labels, order and domain membership", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-lookups-")),
    file = join(dir, "app.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    app = await build({ file, secret: token(), origin });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const url = "/api/v1/lookups";
  assert.equal((await app.inject(url)).statusCode, 401);
  const fixture = JSON.parse(
    readFileSync(
      new URL(
        "../../../packages/contracts/fixtures/lookups.json",
        import.meta.url,
      ),
    ),
  );
  assertSchema({ $ref: "#/components/schemas/Lookups" }, fixture);
  async function get(headers) {
    const res = await app.inject({ url, headers });
    assert.equal(res.statusCode, 200, res.body);
    return contractResponse("GET", "/lookups", res);
  }
  const ceo = await login(app, accounts.ceo);
  const initial = await get(ceo);
  assert.deepEqual(
    { ...initial, timezones: initial.timezones.slice(0, 3) },
    fixture,
  );
  assert.ok(initial.timezones.includes("Asia/Karachi"));
  assert.equal(initial.timezones.length, new Set(initial.timezones).size);
  for (const role of ["marketing_contributor", "bug_reporter"]) {
    const headers = await login(app, accounts[role]);
    assert.deepEqual(await get(headers), initial);
  }
  db.exec(
    "UPDATE lookup_options SET position=99,label='Feature idea' WHERE kind='taskTypes' AND code='task'",
  );
  assert.deepEqual((await get(ceo)).taskTypes.at(-1), {
    code: "task",
    label: "Feature idea",
  });
  db.exec(
    "DELETE FROM lookup_options WHERE kind='specialties' AND code='backend'",
  );
  assert.ok(!(await get(ceo)).specialties.some((o) => o.code === "backend"));
  const invite = await app.inject({
    method: "POST",
    url: "/api/v1/users/invite",
    headers: ceo,
    payload: {
      email: "test@dev.invalid",
      name: "Test",
      role: "junior",
      domain: "software",
      specialty: "backend",
    },
  });
  assert.equal(invite.statusCode, 400);
  assert.equal(invite.json().error.code, "INVALID_SPECIALTY");
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";
import { contractResponse } from "./conformance.mjs";

test("People tabs, invites, specialties and immutable account domains over HTTP", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-domains-")),
    file = join(dir, "test.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    app = await build({ file, secret: token(), origin });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const headers = await login(app, accounts.ceo);
  async function api(method, path, payload, status = 200) {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers,
      payload,
    });
    assert.equal(res.statusCode, status, res.body);
    return contractResponse(method, path, res);
  }
  const invite = (role, domain, specialty, status) =>
    api(
      "POST",
      "/users/invite",
      { name: "New person", email: "new@dev.invalid", role, domain, specialty },
      status,
    );
  assert.equal(
    (await invite("marketing_manager", "software", null, 400)).error.code,
    "DOMAIN_ROLE_MISMATCH",
  );
  await invite("senior", "software", "video_editing", 400);
  await invite("marketing_manager", "marketing", "backend", 400);
  const created = await invite(
    "marketing_contributor",
    "marketing",
    "video_editing",
  );
  for (const [domain, count] of [
    ["software", 5],
    ["marketing", 4],
    ["organization", 1],
  ]) {
    const page = await api("GET", "/users?domain=" + domain);
    assert.equal(page.items.length, count);
    assert.ok(page.items.every((u) => u.domain === domain));
    if (domain === "marketing")
      assert.equal(
        page.items.find((u) => u.id === created.id).specialty,
        "video_editing",
      );
  }
  const first = await api("GET", "/users?domain=software&limit=1");
  assert.ok(first.hasMore);
  const next = await api(
    "GET",
    "/users?domain=software&limit=1&cursor=" + first.nextCursor,
  );
  assert.notEqual(first.items[0].id, next.items[0].id);
  await api(
    "GET",
    "/users?domain=marketing&limit=1&cursor=" + first.nextCursor,
    undefined,
    400,
  );
  for (const [source, target] of [
    ["junior", "marketing_manager"],
    ["marketing_manager", "team_lead"],
    ["marketing_contributor", "ceo"],
    ["ceo", "marketing_manager"],
  ]) {
    const path = "/users/" + accounts[source].id + "/role";
    assert.equal(
      (await api("POST", path, { role: target, expectedVersion: 1 }, 409)).error
        .code,
      "DOMAIN_ROLE_LOCKED",
    );
    assert.throws(
      () =>
        db
          .prepare("UPDATE users SET role=? WHERE public_id=?")
          .run(target, accounts[source].id),
      /Account domain is fixed/,
    );
  }
  const base = "/users/" + accounts.marketing_contributor.id;
  await api(
    "PATCH",
    base + "/specialty",
    { expectedVersion: 1, specialty: "backend" },
    400,
  );
  const edit = await api("PATCH", base + "/specialty", {
    expectedVersion: 1,
    specialty: "web_development",
  });
  assert.equal(edit.domain, "marketing");
  const promoted = await api("POST", base + "/role", {
    expectedVersion: 2,
    role: "marketing_manager",
  });
  assert.equal(promoted.specialty, "web_development");
  assert.equal(promoted.domain, "marketing");
  const cleared = await api("PATCH", base + "/specialty", {
    expectedVersion: 3,
    specialty: null,
  });
  assert.equal(cleared.specialty, null);
  assert.equal((await api("GET", "/auth/me")).domain, "organization");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

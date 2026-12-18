import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { build } from "../server.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";

test("password changes require the current password, revoke the caller's sessions and isolate other accounts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-password-")),
    file = join(dir, "test.sqlite"),
    db = database(file, true);
  const accounts = await seed(db),
    app = await build({ file, origin, secret: token() });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const bystander = await login(app, accounts.manager);
  const identities = (headers) =>
    app.inject({ url: "/api/v1/auth/me", headers });
  for (const account of Object.values(accounts)) {
    // Reuse the manager session so ten roles stay within the 40-login IP budget.
    const other =
        account === accounts.manager ? bystander : await login(app, account),
      headers = await login(app, account);
    const payload = {
      currentPassword: account.password,
      newPassword: token().slice(0, 10),
    };
    const change = (body, auth = headers) =>
      app.inject({
        method: "POST",
        url: "/api/v1/auth/password",
        headers: auth,
        payload: body,
      });
    assert.equal(
      (await change(payload, { ...headers, "x-csrf-token": "invalid" }))
        .statusCode,
      403,
    );
    assert.equal(
      (await change({ ...payload, userId: accounts.ceo.id })).statusCode,
      400,
    );
    assert.equal(
      (
        await change({
          ...payload,
          newPassword: payload.newPassword.slice(0, 9),
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (await change({ ...payload, newPassword: account.password })).json().error
        .code,
      "PASSWORD_UNCHANGED",
    );
    assert.equal(
      (await change({ ...payload, currentPassword: token() })).json().error
        .code,
      "INVALID_CURRENT_PASSWORD",
    );
    assert.equal(
      (await identities(other)).json().error.code,
      "SESSION_REPLACED",
    );
    const changed = await change(payload);
    assert.equal(changed.statusCode, 200, changed.body);
    assert.deepEqual(changed.json(), { ok: true });
    assert.equal(changed.cookies[0].maxAge, 0);
    for (const old of [headers, other])
      assert.equal((await identities(old)).statusCode, 401);
    await login(app, account, 401);
    await login(app, { ...account, password: payload.newPassword });
    if (account === accounts.ceo)
      assert.equal((await identities(bystander)).statusCode, 200);
  }
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM audit_logs WHERE action='changePassword'",
      )
      .get().n,
    Object.keys(accounts).length,
  );
});

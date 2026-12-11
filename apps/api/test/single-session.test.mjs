import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../server.mjs";
import { domain } from "../domain.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { login, origin } from "./login.mjs";

test("latest login survives concurrent sign-ins, stale tabs and stale logout", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-sessions-"));
  const file = join(dir, "test.sqlite");
  const db = database(file, true);
  const accounts = await seed(db);
  const app = await build({ file, secret: token(), origin });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const me = (headers) => app.inject({ url: "/api/v1/auth/me", headers });
  const first = await login(app, accounts.junior);
  const idleDeadline = Date.now() + 600000;
  db.prepare("UPDATE sessions SET idle_until=?").run(idleDeadline);
  const oldId = (await me(first)).json().sessionInstance;
  assert.equal(
    db.prepare("SELECT idle_until FROM sessions").get().idle_until,
    idleDeadline,
  );
  assert.match(oldId, /^[A-Za-z0-9_-]{43}$/);
  await login(app, { ...accounts.junior, password: token() }, 401);
  assert.equal((await me(first)).statusCode, 200);
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const streamController = new AbortController();
  t.after(() => streamController.abort());
  const events = await fetch(
    address + "/api/v1/events?sessionInstance=" + oldId,
    {
      headers: first,
      signal: AbortSignal.any([
        streamController.signal,
        AbortSignal.timeout(15000),
      ]),
    },
  );
  assert.equal(events.status, 200);
  const reader = events.body.getReader();
  assert.match(
    new TextDecoder().decode((await reader.read()).value),
    /event: resync/,
  );
  assert.equal(
    db.prepare("SELECT idle_until FROM sessions").get().idle_until,
    idleDeadline,
  );
  const signIns = await Promise.all([
    login(app, accounts.junior),
    login(app, accounts.junior),
  ]);
  const states = await Promise.all(signIns.map(me));
  assert.deepEqual(states.map((r) => r.statusCode).sort(), [200, 401]);
  let finalEvents = "";
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    finalEvents += new TextDecoder().decode(part.value);
  }
  assert.match(finalEvents, /event: session\.replaced/);
  const latest = signIns[states.findIndex((r) => r.statusCode === 200)];
  assert.equal((await me(first)).json().error.code, "SESSION_REPLACED");
  const staleTab = { ...latest, "x-session-instance": oldId };
  assert.equal((await me(staleTab)).json().error.code, "SESSION_REPLACED");
  const stream = await app.inject({
    url: "/api/v1/events?sessionInstance=" + oldId,
    headers: latest,
  });
  assert.equal(stream.json().error.code, "SESSION_REPLACED");
  const logout = await app.inject({
    method: "POST",
    url: "/api/v1/auth/logout",
    headers: staleTab,
  });
  assert.equal(logout.json().error.code, "SESSION_REPLACED");
  assert.equal(logout.cookies.length, 0);
  const fresh = await me(latest);
  assert.equal(fresh.statusCode, 200);
  assert.notEqual(fresh.json().sessionInstance, oldId);
  assert.equal(
    (
      await me({
        ...latest,
        "x-session-instance": fresh.json().sessionInstance,
      })
    ).statusCode,
    200,
  );
  assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 1);
  const ceo = await login(app, accounts.ceo);
  const people = async () =>
    (await app.inject({ url: "/api/v1/users", headers: ceo })).json().items;
  const online = async () =>
    (await people()).find((u) => u.id === accounts.junior.id).online;
  assert.equal(await online(), true);
  assert.equal(
    (await people()).find((u) => u.id === accounts.ceo.id).online,
    undefined,
  );
  // Advance this in-process worker's clock without delaying the HTTP suite or altering the real session.
  const clock = Date.now();
  const now = t.mock.method(Date, "now", () => clock);
  const local = domain(db, token());
  const sessionFor = (role) =>
    db
      .prepare(
        "SELECT token_hash FROM sessions JOIN users ON users.id=sessions.user_id WHERE role=?",
      )
      .get(role).token_hash;
  const departmentSession = sessionFor("junior");
  const directory = { session: sessionFor("ceo") };
  const present = () =>
    local("users", directory).items.find((u) => u.id === accounts.junior.id)
      .online;
  local("me", { session: departmentSession });
  assert.equal(present(), true);
  now.mock.mockImplementation(() => clock + 120001);
  assert.equal(present(), false);
  local("me", { session: departmentSession });
  assert.equal(present(), true);
  now.mock.restore();
  const ended = await app.inject({
    method: "POST",
    url: "/api/v1/auth/logout",
    headers: latest,
  });
  assert.equal(ended.statusCode, 200);
  assert.equal(await online(), false);
});

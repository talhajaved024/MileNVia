import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { totp } from "../mfa.ts";
import { login, origin } from "./login.mjs";

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "pm-forgot-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true),
    accounts = await seed(db),
    mailbox = [];
  const app = await build({
    file,
    secret: token(),
    origin,
    sendAccountLink: async (email, link, purpose) => {
      mailbox.push({ email, link, purpose });
    },
  });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // The pre-sign-in CSRF pair, as the sign-in page uses it.
  async function publicPost(path, payload) {
    const pre = await app.inject("/api/v1/auth/csrf");
    return app.inject({
      method: "POST",
      url: "/api/v1" + path,
      headers: {
        origin,
        cookie: pre.cookies[0].name + "=" + pre.cookies[0].value,
        "x-csrf-token": pre.json().csrfToken,
      },
      payload,
    });
  }
  const settle = () => delay(20); // the reset email is sent without delaying the answer
  return { app, db, accounts, mailbox, publicPost, settle };
}

test("forgot password emails a reset link only to an active registered account and answers the same either way", async (t) => {
  const { app, accounts, mailbox, publicPost, settle } = await setup(t);
  const me = accounts.junior;
  const forgot = async (email, status = 200) => {
    const res = await publicPost("/auth/forgot-password", { email });
    assert.equal(res.statusCode, status, res.body);
    return res.json();
  };

  // Without the pre-sign-in CSRF token the request is refused.
  const bare = await app.inject({
    method: "POST",
    url: "/api/v1/auth/forgot-password",
    headers: { origin },
    payload: { email: me.email },
  });
  assert.equal(bare.statusCode, 403);

  // Unknown address: the same answer, no email.
  assert.deepEqual(await forgot("nobody@example.test"), { ok: true });
  await settle();
  assert.equal(mailbox.length, 0);

  // Registered address (any case and spacing): one reset email to that account.
  assert.deepEqual(await forgot("  " + me.email.toUpperCase() + " "), {
    ok: true,
  });
  await settle();
  assert.equal(mailbox.length, 1);
  assert.equal(mailbox[0].email, me.email);
  assert.equal(mailbox[0].purpose, "forgot");
  const first = new URL(mailbox[0].link);
  assert.equal(first.origin + first.pathname, origin + "/redeem");

  // A newer request replaces the earlier link.
  await forgot(me.email);
  await settle();
  const second = new URL(mailbox[1].link).searchParams.get("token");
  const redeem = (tokenValue, password) =>
    publicPost("/auth/redeem", { token: tokenValue, password });
  assert.equal(
    (await redeem(first.searchParams.get("token"), "a new password 1"))
      .statusCode,
    400,
  );
  assert.equal(
    (await redeem(second, "a new password 22")).statusCode,
    200,
    "newest link",
  );
  assert.equal((await redeem(second, "another password 3")).statusCode, 400);
  await login(app, me, 401); // the old password no longer works
  await login(app, { email: me.email, password: "a new password 22" });

  // At most 3 emails per account per hour; further requests are answered normally and send nothing.
  await forgot(me.email);
  await forgot(me.email);
  await settle();
  assert.equal(mailbox.length, 3);
});

test("forgot password ignores deactivated accounts and pending invitations, and is rate-limited per address", async (t) => {
  const { app, accounts, mailbox, publicPost, settle } = await setup(t);
  const ceo = await login(app, accounts.ceo);
  const call = async (method, path, payload) =>
    (
      await app.inject({
        method,
        url: "/api/v1" + path,
        headers: ceo,
        payload,
      })
    ).json();
  const invited = await call("POST", "/users/invite", {
    email: "invitee@example.test",
    name: "Invitee",
    role: "trainee",
    domain: "software",
  });
  assert.ok(invited.id);
  await call("POST", "/users/" + accounts.trainee.id + "/deactivate", {
    expectedVersion: 1,
  });
  mailbox.length = 0;
  for (const email of ["invitee@example.test", accounts.trainee.email])
    assert.equal(
      (await publicPost("/auth/forgot-password", { email })).statusCode,
      200,
    );
  await settle();
  assert.equal(mailbox.length, 0);

  // 10 requests per address in 15 minutes (2 used above), whatever the email.
  for (let i = 0; i < 8; i++)
    assert.equal(
      (
        await publicPost("/auth/forgot-password", {
          email: `probe${i}@example.test`,
        })
      ).statusCode,
      200,
    );
  assert.equal(
    (
      await publicPost("/auth/forgot-password", {
        email: accounts.senior.email,
      })
    ).statusCode,
    429,
  );
});

test("a CEO resets another person's two-factor with their own password", async (t) => {
  const { app, db, accounts, mailbox, settle } = await setup(t);
  const senior = accounts.senior;
  const headers = {
    ceo: await login(app, accounts.ceo),
    senior: await login(app, senior),
    manager: await login(app, accounts.manager),
  };
  async function api(role, method, path, payload, status = 200) {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: headers[role],
      payload,
    });
    assert.equal(res.statusCode, status, path + " " + res.body);
    return res.json();
  }
  const findUser = async (id) =>
    (await api("ceo", "GET", "/users")).items.find((u) => u.id === id);
  const reset = (role, target, expectedVersion, password, status) =>
    api(
      role,
      "POST",
      `/users/${target}/mfa-reset`,
      { expectedVersion, password },
      status,
    );
  const ceoPassword = accounts.ceo.password;

  // Not enrolled yet.
  let row = await findUser(senior.id);
  assert.equal(row.mfaEnrolled, false);
  assert.equal(
    (await reset("ceo", senior.id, row.version, ceoPassword, 409)).error.code,
    "NOT_ENROLLED",
  );

  // The senior enrolls.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const { secret } = await api("senior", "POST", "/auth/mfa/enroll", {
    password: senior.password,
  });
  const key = Buffer.from(
    Array.from(secret, (c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
      .join("")
      .match(/.{8}/g)
      .map((s) => parseInt(s, 2)),
  );
  await api("senior", "POST", "/auth/mfa/confirm", {
    otp: totp(key, Math.floor(Date.now() / 30000)),
  });
  row = await findUser(senior.id);
  assert.equal(row.mfaEnrolled, true);

  // Only a CEO, only with the CEO's own password, only with the current version.
  assert.equal(
    (await reset("manager", senior.id, row.version, ceoPassword, 403)).error
      .code,
    "FORBIDDEN",
  );
  assert.equal(
    (await reset("ceo", senior.id, row.version, "wrong password", 403)).error
      .code,
    "FORBIDDEN",
  );
  assert.equal(
    (await reset("ceo", senior.id, row.version + 1, ceoPassword, 409)).error
      .code,
    "STALE_VERSION",
  );
  // A CEO's factor (own or another CEO's) is never removed here.
  const self = await findUser(accounts.ceo.id);
  assert.equal(
    (await reset("ceo", accounts.ceo.id, self.version, ceoPassword, 409)).error
      .code,
    "CEO_FACTOR",
  );

  mailbox.length = 0;
  const updated = await reset("ceo", senior.id, row.version, ceoPassword);
  assert.equal(updated.mfaEnrolled, false);
  assert.equal(updated.version, row.version + 1);
  assert.equal(updated.email, undefined); // the address stays on the server
  await settle();
  assert.deepEqual(
    mailbox.map((m) => [m.email, m.purpose]),
    [[senior.email, "factor-reset"]],
  );
  for (const table of ["mfa_credentials", "recovery_codes", "pending_mfa"])
    assert.equal(
      db
        .prepare(
          `SELECT count(*) n FROM ${table} t JOIN users u ON u.id=t.user_id WHERE u.public_id=?`,
        )
        .get(senior.id).n,
      0,
      table,
    );
  // Their sessions ended; they sign in with the password alone and can set two-factor up again.
  await api("senior", "GET", "/auth/me", undefined, 401);
  headers.senior = await login(app, senior);
  assert.equal((await api("senior", "GET", "/auth/mfa")).enrolled, false);
  await api("senior", "POST", "/auth/mfa/enroll", {
    password: senior.password,
  });
});

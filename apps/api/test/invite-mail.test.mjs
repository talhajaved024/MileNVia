import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { gmailAccountLinkSender } from "../invite-mail.mjs";
import { login, origin } from "./login.mjs";
import { contractResponse } from "./conformance.mjs";

test("Gmail requires a complete sender configuration", () => {
  assert.equal(gmailAccountLinkSender({}), null);
  assert.throws(() =>
    gmailAccountLinkSender({ GMAIL_USER: "sender@example.test" }),
  );
  assert.throws(() =>
    gmailAccountLinkSender({ GMAIL_APP_PASSWORD: "example" }),
  );
});

test("Gmail SMTP uses TLS, the dedicated sender and one recipient", async (t) => {
  let message;
  const transport = t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async (mail) => {
      message = mail;
      return { accepted: [mail.to.address] };
    },
  }));
  const send = gmailAccountLinkSender({
    GMAIL_USER: "team@example.test",
    GMAIL_APP_PASSWORD: "fixture",
  });
  const link = "https://pm.example.test/redeem?token=fixture";
  await send("member@example.test", link);
  const options = transport.mock.calls[0].arguments[0];
  assert.equal(options.host, "smtp.gmail.com");
  assert.equal(options.port, 465);
  assert.equal(options.secure, true);
  assert.equal(message.from.address, options.auth.user);
  assert.deepEqual(message.to, { name: "", address: "member@example.test" });
  assert.ok(message.text.includes(link));
  await send("member@example.test", link, "reset");
  assert.match(message.subject, /reset/i);
  assert.match(message.text, /password reset/);
  assert.ok(message.text.includes(link));
  await send("member@example.test", link, "forgot");
  assert.match(message.subject, /reset/i);
  assert.match(message.text, /from the sign-in page/);
  assert.match(message.text, /ignore this email/);
  assert.ok(message.text.includes(link));
  await send(
    "member@example.test",
    "https://pm.example.test/login",
    "factor-reset",
  );
  assert.match(message.subject, /two-factor/i);
  assert.match(message.text, /set it up again/);
});

test("CEO invites and resends use the persisted mailbox and redeem only the newest link", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-mail-"));
  const file = join(dir, "test.sqlite");
  const db = database(file, true);
  const accounts = await seed(db);
  const mailbox = [];
  const app = await build({
    file,
    secret: token(),
    origin,
    sendAccountLink: async (email, link, purpose) => {
      mailbox.push({ email, link, purpose });
      if (mailbox.length === 1) throw Error("SMTP unavailable");
    },
  });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const headers = await login(app, accounts.ceo);
  async function post(path, payload, status = 200, auth = headers) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1" + path,
      headers: auth,
      payload,
    });
    assert.equal(res.statusCode, status);
    return contractResponse("POST", path, res);
  }
  const first = await post("/users/invite", {
    name: "New person",
    role: "junior",
    email: "Invited+QA@Example.Test",
  });
  assert.equal(first.delivery, "unconfirmed");
  const saved = db
    .prepare("SELECT email FROM users WHERE public_id=?")
    .get(first.id).email;
  assert.equal(saved, "invited+qa@example.test");
  assert.equal(mailbox[0].email, saved);
  const path = "/users/" + first.id + "/resend-invite";
  await post(path, { expectedVersion: 1, email: "other@example.test" }, 400);
  await post(
    path,
    { expectedVersion: 1 },
    403,
    await login(app, accounts.manager),
  );
  const second = await post(path, { expectedVersion: 1 });
  assert.equal(second.delivery, "accepted");
  assert.equal(mailbox[1].email, saved);
  const url = new URL(mailbox[1].link);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, "/redeem");
  // Once Gmail accepted the email, only the recipient holds the link: the CEO's response has no token.
  assert.equal(second.token, undefined);
  assert.match(url.searchParams.get("token"), /^[A-Za-z0-9_-]{20,}$/);
  await post(path, { expectedVersion: 1 }, 409);
  const pre = await app.inject("/api/v1/auth/csrf");
  const auth = {
    origin,
    cookie: "pm_pre=" + pre.cookies[0].value,
    "x-csrf-token": pre.json().csrfToken,
  };
  const password = token();
  await post("/auth/redeem", { token: first.token, password }, 400, auth);
  await post(
    "/auth/redeem",
    { token: url.searchParams.get("token"), password },
    200,
    auth,
  );
  await post(
    "/auth/redeem",
    { token: url.searchParams.get("token"), password },
    400,
    auth,
  );
  await post(path, { expectedVersion: 3 }, 409);
  assert.equal(mailbox.length, 2);
  const resetPath = "/users/" + first.id + "/password-reset";
  const signedIn = await login(app, { email: saved, password });
  const manager = await login(app, accounts.manager);
  await post(resetPath, { expectedVersion: 3 }, 403, manager);
  await post(
    resetPath,
    { expectedVersion: 3, email: "other@example.test" },
    400,
  );
  const reset = await post(resetPath, { expectedVersion: 3 });
  assert.equal(reset.delivery, "accepted");
  assert.equal(reset.token, undefined);
  await post(resetPath, { expectedVersion: 3 }, 409);
  assert.equal(mailbox.length, 3);
  const resetToken = new URL(mailbox[2].link).searchParams.get("token");
  assert.deepEqual(mailbox[2], {
    email: saved,
    purpose: "reset",
    link: origin + "/redeem?token=" + resetToken,
  });
  const replacementPassword = token();
  await post(
    "/auth/redeem",
    { token: resetToken, password: replacementPassword },
    200,
    auth,
  );
  await post(
    "/auth/redeem",
    { token: resetToken, password: replacementPassword },
    400,
    auth,
  );
  assert.equal(
    (await app.inject({ url: "/api/v1/auth/me", headers: signedIn }))
      .statusCode,
    401,
  );
  await login(app, { email: saved, password: replacementPassword });
  // A CEO invitation follows the same redemption flow. Cancelled invitations return to pending on activation.
  const invited = await post("/users/invite", {
    name: "Second CEO",
    role: "ceo",
    email: "second-ceo@example.test",
  });
  const account = "/users/" + invited.id;
  const originalToken = new URL(mailbox.at(-1).link).searchParams.get("token");
  const revoked = await post(account + "/deactivate", { expectedVersion: 1 });
  const pending = await post(account + "/activate", {
    expectedVersion: revoked.version,
  });
  assert.equal(pending.active, false);
  assert.equal(pending.canResendInvite, true);
  await post("/auth/redeem", { token: originalToken, password }, 400, auth);
  await post(account + "/resend-invite", { expectedVersion: pending.version });
  const freshToken = new URL(mailbox.at(-1).link).searchParams.get("token");
  await post("/auth/redeem", { token: freshToken, password }, 200, auth);
  const secondCeo = { email: "second-ceo@example.test", password };
  const priorSession = await login(app, secondCeo);
  const current = db
    .prepare("SELECT version FROM users WHERE public_id=?")
    .get(invited.id);
  const inactive = await post(account + "/deactivate", {
    expectedVersion: current.version,
  });
  await login(app, secondCeo, 401);
  await post(account + "/activate", { expectedVersion: current.version }, 409);
  const restored = await post(account + "/activate", {
    expectedVersion: inactive.version,
  });
  assert.equal(restored.role, "ceo");
  assert.equal(restored.active, true);
  await post(account + "/activate", { expectedVersion: restored.version }, 409);
  assert.equal(
    (await app.inject({ url: "/api/v1/auth/me", headers: priorSession }))
      .statusCode,
    401,
  );
  await login(app, secondCeo);
});

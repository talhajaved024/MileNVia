import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { origin } from "./login.mjs";
import { build } from "../server.mjs";
import { database } from "../database.ts";
import { seed } from "../accounts.mjs";
import { token } from "../security.ts";
import { totp } from "../mfa.ts";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const decode = (secret) =>
  Buffer.from(
    Array.from(secret, (c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
      .join("")
      .match(/.{8}/g)
      .map((s) => parseInt(s, 2)),
  );

test("an enrolled user resets two-factor with the password and the current factor", async (t) => {
  // Authenticator codes must come from increasing 30-second steps (replay protection), and only the previous,
  // current and next step are accepted. Start early in a step so the three used below stay valid throughout.
  if (Date.now() % 30000 > 15000) await delay(30000 - (Date.now() % 30000));
  const c = Math.floor(Date.now() / 30000);
  const dir = mkdtempSync(join(tmpdir(), "pm-mfa-reset-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true),
    accounts = await seed(db),
    notices = [],
    app = await build({
      file,
      secret: token(),
      origin,
      sendAccountLink: async (email, link, purpose) => {
        notices.push({ email, link, purpose });
      },
    });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const me = accounts.senior;
  async function signIn(otp, status = 200) {
    const pre = await app.inject("/api/v1/auth/csrf");
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin,
        cookie: pre.cookies[0].name + "=" + pre.cookies[0].value,
        "x-csrf-token": pre.json().csrfToken,
      },
      payload: { email: me.email, password: me.password, otp },
    });
    assert.equal(res.statusCode, status, res.body);
    if (status !== 200) return res.json().error.code;
    return {
      origin,
      cookie: "pm_session=" + res.cookies[0].value,
      "x-csrf-token": res.json().csrfToken,
    };
  }
  let headers = await signIn(undefined);
  async function api(path, payload, status = 200) {
    const res = await app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1/auth/mfa" + path,
      headers,
      payload,
    });
    assert.equal(res.statusCode, status, path + " " + res.body);
    return res.json();
  }
  const reset = (otp, status, password = me.password) =>
    api("/reset", { password, otp }, status);

  // Nothing to reset before enrolment.
  assert.equal((await reset("123456", 409)).error.code, "NOT_ENROLLED");
  const first = decode(
    (await api("/enroll", { password: me.password })).secret,
  );
  const { codes: oldCodes } = await api("/confirm", {
    otp: totp(first, c - 1),
  });
  headers = await signIn(oldCodes[7]);
  assert.equal((await api("")).recoveryCodesRemaining, 7);
  assert.equal(
    (await api("/enroll", { password: me.password }, 409)).error.code,
    "ALREADY_ENROLLED",
  );

  // Both the password and the current factor are required. A wrong code is a 403, so the session survives.
  assert.equal(
    (await reset(totp(first, c), 403, "wrong-password")).error.code,
    "FORBIDDEN",
  );
  assert.equal((await reset("000000", 403)).error.code, "INVALID_FACTOR");
  await api("");

  // A recovery code proves the factor too (for a lost phone) and is consumed.
  const pending = decode((await reset(oldCodes[0])).secret);
  assert.equal((await api("")).recoveryCodesRemaining, 6);
  // Until the new key is confirmed, the old authenticator still signs in.
  headers = await signIn(totp(first, c));
  // Starting again replaces the abandoned pending key.
  const second = decode((await reset(totp(first, c + 1))).secret);
  assert.notDeepEqual(second, pending);
  assert.equal(
    (await api("/confirm", { otp: totp(pending, c) }, 403)).error.code,
    "INVALID_FACTOR",
  );
  const { codes: newCodes } = await api("/confirm", {
    otp: totp(second, c),
  });
  assert.equal(newCodes.length, 8);
  await api("", undefined, 401); // every session ended

  // The old key and old recovery codes no longer work; the new ones do.
  assert.equal(await signIn(totp(first, c + 1), 401), "INVALID_FACTOR");
  assert.equal(await signIn(oldCodes[1], 401), "INVALID_FACTOR");
  headers = await signIn(totp(second, c + 1));
  assert.equal((await api("")).recoveryCodesRemaining, 8);
  headers = await signIn(newCodes[0]);
  assert.equal((await api("")).recoveryCodesRemaining, 7);

  // Three wrong codes in 15 minutes stop further attempts, even with a valid recovery code, which stays unused.
  for (let i = 0; i < 3; i++)
    assert.equal((await reset("000000", 403)).error.code, "INVALID_FACTOR");
  const disable = (otp, status = 200) =>
    api("/disable", { password: me.password, otp }, status);
  assert.equal((await disable(newCodes[1], 429)).error.code, "LIMIT");
  assert.equal((await api("")).recoveryCodesRemaining, 7);
  headers = await signIn(newCodes[2]);
  await reset(newCodes[3], 200);
  assert.deepEqual(await disable(newCodes[4]), { ok: true });
  assert.deepEqual(await api(""), {
    enrolled: false,
    recoveryCodesRemaining: 0,
  });
  assert.equal(db.prepare("SELECT count(*) n FROM pending_mfa").get().n, 0);
  assert.deepEqual(notices, [
    {
      email: me.email,
      link: new URL("/login", origin).href,
      purpose: "factor-disabled",
    },
  ]);
  headers = await signIn(undefined);
  assert.equal((await disable(newCodes[5], 409)).error.code, "NOT_ENROLLED");
});

import assert from "node:assert/strict";
export const origin = "http://localhost:5173";
export async function login(app, account, expectedStatus = 200) {
  const pre = await app.inject("/api/v1/auth/csrf");
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: {
      origin,
      cookie: pre.cookies[0].name + "=" + pre.cookies[0].value,
      "x-csrf-token": pre.json().csrfToken,
    },
    payload: { email: account.email, password: account.password },
  });
  assert.equal(res.statusCode, expectedStatus, res.body);
  if (expectedStatus !== 200) return;
  return {
    origin,
    cookie: "pm_session=" + res.cookies[0].value,
    "x-csrf-token": res.json().csrfToken,
  };
}

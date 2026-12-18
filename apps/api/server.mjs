import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, access, unlink } from "node:fs/promises";
import { receiveBug } from "./bug-upload.mjs";
import { receive, readObject } from "./files.mjs";
import { gmailAccountLinkSender } from "./invite-mail.mjs";
import { startJobs } from "./jobs.mjs";
import Fastify, { LogController } from "fastify";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { workerClient } from "./pool.mjs";
import {
  hash,
  mac,
  equal,
  token,
  passwordHash,
  matchesPassword,
  fail,
} from "./security.ts";
const contract = JSON.parse(
  readFileSync(
    new URL("../../packages/contracts/openapi.yaml", import.meta.url),
  ),
);
function expand(schema) {
  if (schema?.$ref)
    return expand(contract.components.schemas[schema.$ref.split("/").pop()]);
  if (Array.isArray(schema)) return schema.map(expand);
  if (schema && typeof schema === "object")
    return Object.fromEntries(
      Object.entries(schema).map(([k, v]) => [k, expand(v)]),
    );
  return schema;
}
function paramsSchema(parameters, location) {
  const fields = parameters.filter((p) => p.in === location);
  return {
    type: "object",
    properties: Object.fromEntries(
      fields.map((p) => [p.name, expand(p.schema)]),
    ),
    required: fields.filter((p) => p.required).map((p) => p.name),
    additionalProperties: false,
  };
}
export async function build({
  file,
  secret,
  origin,
  production = false,
  logger = false,
  trustedProxy = false,
  sendAccountLink = null,
  uploads = join(dirname(file), "uploads"),
  backups = join(dirname(file), "backups"),
  results = join(dirname(file), "results"),
}) {
  if (
    !file ||
    !secret ||
    secret.length < 32 ||
    new URL(origin).origin !== origin
  )
    throw Error("Invalid database, origin or session secret");
  if (production && !origin.startsWith("https://"))
    throw Error("HTTPS origin required");
  const app = Fastify({
    logger,
    trustProxy: trustedProxy,
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: randomUUID,
    bodyLimit: 16384,
    requestTimeout: 15000,
    connectionTimeout: 20000,
    ajv: {
      customOptions: {
        removeAdditional: false,
        allowUnionTypes: true,
        allErrors: true,
      },
    },
  });
  for (const dir of [uploads, backups, results]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await access(dir, constants.R_OK | constants.W_OK);
  }
  const db = workerClient({ file, secret, production });
  app.addContentTypeParser("multipart/form-data", (req, payload, done) =>
    done(null, payload),
  );
  try {
    await db.call("ready");
  } catch (e) {
    await db.close();
    throw e;
  }
  app.decorate("workerMetrics", db.metrics);
  const stopJobs = await startJobs(db, { file, uploads, backups, results });
  app.addHook("onClose", async () => {
    await stopJobs();
    await db.close();
  });
  const liveStreams = new Set();
  app.addHook("preClose", async () => {
    for (const stream of liveStreams) stream.end();
  });
  let uploadsInFlight = 0;
  const dummy = await passwordHash(token()),
    limits = new Map();
  let hashing = 0;
  const cleaner = setInterval(() => {
    for (const [k, v] of limits) if (v.until <= Date.now()) limits.delete(k);
  }, 60000).unref();
  app.addHook("onClose", async () => clearInterval(cleaner));
  function bucket(k, windowMs) {
    let b = limits.get(k);
    if (!b || b.until <= Date.now()) {
      limits.delete(k);
      if (limits.size >= 50000) {
        for (const [key, v] of limits)
          if (v.until <= Date.now()) limits.delete(key);
        // Still full: drop the oldest bucket (Map order) instead of refusing every new client.
        if (limits.size >= 50000) limits.delete(limits.keys().next().value);
      }
      b = { count: 0, until: Date.now() + windowMs };
      limits.set(k, b);
    }
    return b;
  }
  function throttle(k, max, windowMs = 60000) {
    if (++bucket(k, windowMs).count > max) fail(429, "LIMIT");
  }
  const exhausted = (k, max) => {
    const b = limits.get(k);
    return !!b && b.until > Date.now() && b.count >= max;
  };
  // An IPv6 client controls a whole /64, so the address limits key on the prefix.
  function client(ip) {
    if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip;
    const [head, tail] = ip.split("%")[0].split("::"),
      h = head ? head.split(":") : [],
      t = tail ? tail.split(":") : [],
      groups =
        tail === undefined
          ? h
          : [
              ...h,
              ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"),
              ...t,
            ];
    return groups
      .slice(0, 4)
      .map((g) => parseInt(g || "0", 16).toString(16))
      .join(":")
      .concat("::/64");
  }
  // Argon2 runs at most four at a time; a burst waits briefly for a slot before it is refused.
  async function acquireHash() {
    for (const deadline = Date.now() + 2000; hashing >= 4; ) {
      if (Date.now() >= deadline) fail(429, "LIMIT");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    hashing++;
  }
  // __Host- cookies cannot be set or overwritten by any other *.brandmatrix.net site (they need Secure, Path=/
  // and no Domain), so a sibling app cannot plant a session or pre-auth cookie. Plain names over local HTTP.
  const SESSION = production ? "__Host-pm_session" : "pm_session",
    PRE = production ? "__Host-pm_pre" : "pm_pre";
  const sessionCookie = new RegExp(
    "(?:^|;\\s*)" + SESSION + "=[A-Za-z0-9_-]{43}(?:;|$)",
  );
  const streamsPerUser = new Map();
  const cookie = (name, value, age) =>
    name +
    "=" +
    value +
    "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
    age +
    (production ? "; Secure" : "");
  app.addHook("onResponse", async (req, reply) => {
    req.log.info(
      {
        route: req.routeOptions.url,
        status: reply.statusCode,
        ms: reply.elapsedTime,
      },
      "Request complete",
    );
  });
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("cache-control", "no-store")
      .header("x-content-type-options", "nosniff")
      .header("x-request-id", req.id);
  });
  const errorReply = (reply, status, code, req, details = []) => {
    if ([429, 503].includes(status))
      reply.header("retry-after", status === 429 ? "60" : "1");
    return reply.code(status).send({
      error: {
        code,
        message:
          code === "SESSION_REPLACED"
            ? "You were signed out because your account was signed in somewhere else."
            : code.replaceAll("_", " ").toLowerCase(),
        details,
      },
      requestId: req.id,
    });
  };
  app.setNotFoundHandler((req, reply) =>
    errorReply(reply, 404, "NOT_FOUND", req),
  );
  app.setErrorHandler((e, req, reply) => {
    const status = e.status ?? (e.validation ? 400 : (e.statusCode ?? 500));
    if (status >= 500)
      req.log.error({ status, requestId: req.id }, "Request failed");
    const details = (e.validation ?? []).slice(0, 16).map((v) => {
      const missing =
        v.keyword === "required" ? "/" + v.params.missingProperty : "";
      return (v.instancePath + missing || "/") + ": " + v.keyword;
    });
    return errorReply(
      reply,
      status,
      e.status && e.code
        ? e.code
        : status === 500
          ? "INTERNAL"
          : "INVALID_REQUEST",
      req,
      details,
    );
  });
  for (const [path, methods] of Object.entries(contract.paths))
    for (const [method, operation] of Object.entries(methods)) {
      const id = operation.operationId,
        body = operation.requestBody?.content["application/json"]?.schema;
      const success = operation.responses[200] ?? operation.responses[202],
        dto = success.content["application/json"]?.schema;
      const schema = {
        params: paramsSchema(operation.parameters, "path"),
        querystring: paramsSchema(operation.parameters, "query"),
        response: dto
          ? { [operation.responses[202] ? 202 : 200]: expand(dto) }
          : {},
      };
      if (body) schema.body = expand(body);
      app.route({
        onRequest: async (req) => {
          if (
            operation.security.length &&
            !sessionCookie.test(req.headers.cookie ?? "")
          )
            fail(401, "UNAUTHENTICATED");
          if (
            body &&
            req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
              "application/json"
          )
            fail(400, "INVALID_REQUEST");
        },
        method: method.toUpperCase(),
        url: "/api/v1" + path.replace(/\{(\w+)\}/g, ":$1"),
        schema,
        handler: async (req, reply) => {
          if (id === "live") return { ok: true };
          if (id === "ready") {
            try {
              await Promise.all(
                [uploads, backups, results].map((d) =>
                  access(d, constants.R_OK | constants.W_OK),
                ),
              );
              return await db.call("ready");
            } catch {
              fail(503, "NOT_READY");
            }
          }
          const cookies = Object.fromEntries(
            (req.headers.cookie ?? "")
              .split(";")
              .map((s) => s.trim().split("=")),
          );
          const session = hash(cookies[SESSION] ?? "");
          if (operation.security.length) {
            const expected =
              req.headers["x-session-instance"] ??
              (id === "events" ? req.query.sessionInstance : undefined);
            if (
              expected !== undefined &&
              !equal(expected, mac(secret, "instance:" + session))
            )
              fail(401, "SESSION_REPLACED");
          }
          if (id === "csrf") {
            const nonce = token();
            reply.header("set-cookie", cookie(PRE, nonce, 600));
            return { csrfToken: mac(secret, "pre:" + nonce) };
          }
          if (method !== "get") {
            if (req.headers.origin !== origin) fail(403, "BAD_ORIGIN");
            const pre =
                id === "login" || id === "redeem" || id === "forgotPassword",
              value = pre ? cookies[PRE] : session;
            if (
              !value ||
              !equal(
                req.headers["x-csrf-token"],
                mac(secret, (pre ? "pre:" : "session:") + value),
              )
            )
              fail(403, "BAD_CSRF");
            if (
              id !== "upload" &&
              id !== "reportBug" &&
              !body &&
              req.body !== undefined
            )
              fail(400, "INVALID_REQUEST");
          }
          if (id === "forgotPassword") {
            throttle("forgot:" + client(req.ip), 10, 900000);
            const email = req.body.email.trim().toLowerCase(),
              mailbox = "forgot-mail:" + hash(email);
            // At most 3 reset emails per account per hour. Counted for every address, registered or not, and
            // answered like any other request, so neither the limit nor the answer reveals whether an account exists.
            if (exhausted(mailbox, 3)) return { ok: true };
            bucket(mailbox, 3600000).count++;
            const issued = await db.call("forgotPassword", {
              email,
              requestId: req.id,
            });
            if (issued && sendAccountLink) {
              const link = new URL("/redeem", origin);
              link.searchParams.set("token", issued.token);
              // Not awaited: a registered address must not answer more slowly than an unknown one.
              sendAccountLink(issued.email, link.href, "forgot").catch(() =>
                req.log.warn(
                  { requestId: req.id },
                  "Password reset email unconfirmed",
                ),
              );
            }
            return { ok: true };
          }
          if (id === "redeem") {
            throttle("redeem:" + client(req.ip), 10);
            await acquireHash();
            try {
              return await db.call("redeem", {
                digest: hash(req.body.token),
                passwordHash: await passwordHash(req.body.password),
                requestId: req.id,
              });
            } finally {
              hashing--;
            }
          }
          if (id === "login") {
            const email = req.body.email.trim().toLowerCase(),
              address = client(req.ip),
              account = "user:" + hash(email),
              pair = "pair:" + hash(email + "\n" + address);
            throttle("ip:" + address, 40);
            // Only failed sign-ins count against an account, over 15 minutes: 5 from one address and 30 in all.
            // One address cannot lock the owner out, and spread-out guessing is capped near 2,900 a day.
            if (exhausted(pair, 5) || exhausted(account, 30))
              fail(429, "LIMIT");
            await acquireHash();
            try {
              const row = await db.call("credentials", { email }),
                stored = row?.password_hash ?? dummy;
              const valid = await matchesPassword(req.body.password, stored);
              if (!valid || !row) fail(401, "UNAUTHENTICATED");
              const raw = token(),
                session = hash(raw);
              const identity = await db.call("issue", {
                user: row.public_id,
                verifiedHash: stored,
                otp: req.body.otp,
                session,
                requestId: req.id,
              });
              reply.header("set-cookie", [
                cookie(SESSION, raw, 43200),
                cookie(PRE, "", 0),
              ]);
              limits.delete(pair);
              limits.delete(account);
              return identity;
            } catch (error) {
              if (
                error.code === "UNAUTHENTICATED" ||
                error.code === "INVALID_FACTOR"
              ) {
                bucket(pair, 900000).count++;
                bucket(account, 900000).count++;
              }
              throw error;
            } finally {
              hashing--;
            }
          }
          const base = {
            session,
            params: req.params,
            query: req.query,
            body: id === "upload" || id === "reportBug" ? undefined : req.body,
            requestId: req.id,
          };
          if (
            id === "enrollFactor" ||
            id === "disableFactor" ||
            id === "resetFactor" ||
            id === "resetUserFactor" ||
            id === "changePassword"
          ) {
            const changing = id === "changePassword",
              resetting = id === "resetFactor" || id === "disableFactor",
              factorFailures = "factor-reset:" + session;
            throttle(id + ":" + session, 5);
            // A reset also needs the current factor: at most 3 wrong codes per 15 minutes. A session already passed
            // two-factor at sign-in, so this only slows someone holding a stolen session and the password.
            if (resetting && exhausted(factorFailures, 3)) fail(429, "LIMIT");
            await acquireHash();
            try {
              const { password_hash } = await db.call("factorCredential", {
                session,
              });
              const current = changing
                ? req.body.currentPassword
                : req.body.password;
              if (!(await matchesPassword(current, password_hash)))
                fail(403, changing ? "INVALID_CURRENT_PASSWORD" : "FORBIDDEN");
              if (changing) {
                if (current === req.body.newPassword)
                  fail(400, "PASSWORD_UNCHANGED");
                const result = await db.call(id, {
                  session,
                  requestId: req.id,
                  verifiedHash: password_hash,
                  passwordHash: await passwordHash(req.body.newPassword),
                });
                reply.header("set-cookie", cookie(SESSION, "", 0));
                return result;
              }
              try {
                if (id === "resetUserFactor") {
                  const { email, ...user } = await db.call(id, {
                    session,
                    requestId: req.id,
                    verifiedHash: password_hash,
                    params: req.params,
                    body: { expectedVersion: req.body.expectedVersion },
                  });
                  // Tell the person, so a reset they did not ask for does not go unnoticed. Best effort.
                  sendAccountLink?.(
                    email,
                    new URL("/login", origin).href,
                    "factor-reset",
                  ).catch(() =>
                    req.log.warn(
                      { requestId: req.id },
                      "Two-factor reset notice unconfirmed",
                    ),
                  );
                  return user;
                }
                const result = await db.call(id, {
                  session,
                  requestId: req.id,
                  verifiedHash: password_hash,
                  body: resetting ? { otp: req.body.otp } : undefined,
                });
                if (id === "disableFactor") {
                  sendAccountLink?.(
                    result.email,
                    new URL("/login", origin).href,
                    "factor-disabled",
                  ).catch(() =>
                    req.log.warn(
                      { requestId: req.id },
                      "Two-factor disable notice unconfirmed",
                    ),
                  );
                  return { ok: true };
                }
                return result;
              } catch (error) {
                if (resetting && error?.code === "INVALID_FACTOR")
                  bucket(factorFailures, 900000).count++;
                throw error;
              }
            } finally {
              hashing--;
            }
          }
          if (id === "upload" || id === "reportBug") {
            const isBug = id === "reportBug";
            const key = req.headers["idempotency-key"];
            if (
              isBug &&
              !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key ?? "")
            )
              fail(400, "INVALID_KEY");
            await db.call(isBug ? "checkBugProject" : "task", {
              session,
              params: req.params,
            });
            if (
              !req.headers["content-type"]?.startsWith("multipart/form-data;")
            )
              fail(400, "INVALID_MULTIPART");
            throttle("upload:" + session, 30);
            if (uploadsInFlight >= 4) fail(429, "LIMIT");
            uploadsInFlight++;
            try {
              if (isBug) {
                const submission = await receiveBug(
                  req.body,
                  req.headers,
                  uploads,
                  operation.requestBody.content["multipart/form-data"].schema,
                );
                let stored = false;
                try {
                  const result = await db.call(id, {
                    ...base,
                    ...submission,
                    key,
                  });
                  stored = !result.replayed;
                  return result.report;
                } finally {
                  if (!stored && submission.file)
                    await unlink(join(uploads, submission.file.key));
                }
              }
              const file = await receive(req.body, req.headers, uploads);
              try {
                return await db.call("upload", { ...base, file });
              } catch (e) {
                await unlink(join(uploads, file.key));
                throw e;
              }
            } finally {
              uploadsInFlight--;
            }
          }
          if (id === "download") {
            const item = await db.call(id, base);
            reply
              .header(
                "content-disposition",
                'attachment; filename="' + item.name + '"',
              )
              .type("application/octet-stream");
            return reply.send(await readObject(uploads, item.key));
          }
          if (id === "jobResult") {
            const job = await db.call(id, base);
            reply
              .type("text/csv")
              .header(
                "content-disposition",
                'attachment; filename="tasks.csv"',
              );
            return reply.send(await readObject(results, job.id));
          }
          if (id === "events") {
            const identity = await db.call("me", base);
            // Each department receives only its own changes on the one stream: software task events, marketing
            // tracker events, or both for the CEO.
            const software = identity.canAccessSoftware === true,
              marketingFeed = identity.canAccessMarketing === true;
            if (!software && !marketingFeed) fail(403, "FORBIDDEN");
            const open = streamsPerUser.get(identity.id) ?? 0;
            // One account (any number of tabs) cannot take every live-update slot.
            if (liveStreams.size >= 64 || open >= 8) fail(429, "LIMIT");
            const resume = req.headers["last-event-id"];
            let after = 0,
              marketingAfter = null;
            if (resume) {
              const [seq, signature] = resume.split(".");
              if (
                !/^\d{1,15}(?:-\d{1,15})?$/.test(seq) ||
                !equal(signature, mac(secret, identity.id + seq))
              )
                fail(400, "INVALID_CURSOR");
              const [softwareSeq, marketingSeq] = seq.split("-");
              after = Number(softwareSeq);
              if (marketingSeq !== undefined)
                marketingAfter = Number(marketingSeq);
            }
            // A new stream starts marketing at the latest change; the resync event refreshes the views.
            if (marketingFeed && marketingAfter === null)
              marketingAfter = await db.call("marketingEventCursor", base);
            const cursor = () => {
              const seq = marketingFeed
                ? after + "-" + marketingAfter
                : String(after);
              return "id: " + seq + "." + mac(secret, identity.id + seq) + "\n";
            };
            reply.hijack();
            const out = reply.raw;
            liveStreams.add(out);
            streamsPerUser.set(identity.id, open + 1);
            out.writeHead(200, {
              "content-type": "text/event-stream",
              "cache-control": "no-store",
              "x-accel-buffering": "no",
            });
            out.write("event: resync\ndata: {}\n\n");
            let busy = false;
            const tick = async () => {
              if (busy || out.destroyed) return;
              busy = true;
              try {
                const events = software
                  ? await db.call("events", { ...base, after })
                  : [];
                const changes = marketingFeed
                  ? await db.call("marketingEvents", {
                      ...base,
                      after: marketingAfter,
                    })
                  : [];
                let flowing = true;
                for (const e of events) {
                  after = e.id;
                  flowing = out.write(
                    cursor() +
                      "event: task.changed\ndata: " +
                      JSON.stringify({ taskId: e.task }) +
                      "\n\n",
                  );
                  if (!flowing) break;
                }
                for (const e of flowing ? changes : []) {
                  marketingAfter = e.id;
                  flowing = out.write(
                    cursor() +
                      "event: marketing.changed\ndata: " +
                      JSON.stringify({
                        brandId: e.brand,
                        taskId: e.task ?? null,
                      }) +
                      "\n\n",
                  );
                  if (!flowing) break;
                }
                if (!flowing) out.end();
                else if (!events.length && !changes.length)
                  out.write(": heartbeat\n\n");
              } catch (error) {
                if (error.code === "SESSION_REPLACED" && !out.destroyed)
                  out.write("event: session.replaced\ndata: {}\n\n");
                out.end();
              } finally {
                busy = false;
              }
            };
            const timer = setInterval(tick, 3000).unref();
            out.once("close", () => {
              clearInterval(timer);
              liveStreams.delete(out);
              const left = (streamsPerUser.get(identity.id) ?? 1) - 1;
              if (left > 0) streamsPerUser.set(identity.id, left);
              else streamsPerUser.delete(identity.id);
            });
            await tick();
            return;
          }
          if (operation.responses[202]) reply.code(202);
          const key = req.headers["idempotency-key"];
          if (
            key &&
            (!operation.parameters.some((p) => p.name === "Idempotency-Key") ||
              !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key))
          )
            fail(400, "INVALID_KEY");
          const issuesAccountLink =
            id === "invite" || id === "resendInvite" || id === "resetToken";
          if (issuesAccountLink) throttle("account-link:" + session, 20);
          const result = await db.call(id, {
            session,
            params: req.params,
            query: req.query,
            body: req.body,
            key,
            requestId: req.id,
          });
          if (issuesAccountLink) {
            const { email, ...accountLink } = result;
            let delivery = "manual";
            if (sendAccountLink) {
              const link = new URL("/redeem", origin);
              link.searchParams.set("token", accountLink.token);
              try {
                await sendAccountLink(
                  email,
                  link.href,
                  id === "resetToken" ? "reset" : "invite",
                );
                delivery = "accepted";
              } catch {
                req.log.warn(
                  { requestId: req.id },
                  "Account email acceptance unconfirmed",
                );
                delivery = "unconfirmed";
              }
            }
            // Once Gmail accepted the email, only the recipient holds the link: the CEO never sees a usable token
            // and cannot redeem it to sign in as that person. The token is returned only to be shared by hand.
            if (delivery === "accepted") delete accountLink.token;
            return { ...accountLink, delivery };
          }
          if (id === "logout")
            reply.header("set-cookie", cookie(SESSION, "", 0));
          return result;
        },
      });
    }
  await app.ready();
  return app;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const production = process.env.NODE_ENV === "production";
  const app = await build({
    file: process.env.DB_FILE,
    secret: process.env.SESSION_SECRET,
    origin: process.env.ORIGIN,
    production,
    logger: true,
    sendAccountLink: gmailAccountLinkSender(process.env),
    uploads: process.env.UPLOADS_DIR,
    backups: process.env.BACKUPS_DIR,
    results: process.env.RESULTS_DIR,
    trustedProxy: process.env.TRUSTED_PROXY || false,
  });
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => app.close());
  await app.listen({
    port: Number(process.env.PORT ?? 3001),
    host: process.env.HOST ?? "127.0.0.1",
  });
}

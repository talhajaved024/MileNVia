import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, access, unlink } from "node:fs/promises";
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
  function throttle(k, max) {
    let bucket = limits.get(k);
    if (!bucket || bucket.until <= Date.now()) {
      if (limits.size >= 8192) fail(429, "LIMIT");
      bucket = { count: 0, until: Date.now() + 60000 };
      limits.set(k, bucket);
    }
    if (++bucket.count > max) fail(429, "LIMIT");
  }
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
            !/(?:^|;\s*)pm_session=[A-Za-z0-9_-]{43}(?:;|$)/.test(
              req.headers.cookie ?? "",
            )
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
          const session = hash(cookies.pm_session ?? "");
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
            reply.header("set-cookie", cookie("pm_pre", nonce, 600));
            return { csrfToken: mac(secret, "pre:" + nonce) };
          }
          if (method !== "get") {
            if (req.headers.origin !== origin) fail(403, "BAD_ORIGIN");
            const pre = id === "login" || id === "redeem",
              value = pre ? cookies.pm_pre : session;
            if (
              !value ||
              !equal(
                req.headers["x-csrf-token"],
                mac(secret, (pre ? "pre:" : "session:") + value),
              )
            )
              fail(403, "BAD_CSRF");
            if (id !== "upload" && !body && req.body !== undefined)
              fail(400, "INVALID_REQUEST");
          }
          if (id === "redeem") {
            throttle("redeem:" + req.ip, 10);
            if (hashing >= 4) fail(429, "LIMIT");
            hashing++;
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
            const email = req.body.email.trim().toLowerCase();
            throttle("ip:" + req.ip, 40);
            throttle("user:" + hash(email), 10);
            if (hashing >= 4) fail(429, "LIMIT");
            hashing++;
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
                cookie("pm_session", raw, 43200),
                cookie("pm_pre", "", 0),
              ]);
              return identity;
            } finally {
              hashing--;
            }
          }
          const base = {
            session,
            params: req.params,
            query: req.query,
            body: id === "upload" ? undefined : req.body,
            requestId: req.id,
          };
          if (id === "enrollFactor" || id === "changePassword") {
            const changing = id === "changePassword";
            throttle(id + ":" + session, 5);
            if (hashing >= 4) fail(429, "LIMIT");
            hashing++;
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
                reply.header("set-cookie", cookie("pm_session", "", 0));
                return result;
              }
              return await db.call(id, {
                session,
                requestId: req.id,
                verifiedHash: password_hash,
              });
            } finally {
              hashing--;
            }
          }
          if (id === "upload") {
            await db.call("task", { session, params: req.params });
            if (
              !req.headers["content-type"]?.startsWith("multipart/form-data;")
            )
              fail(400, "INVALID_MULTIPART");
            if (uploadsInFlight >= 4) fail(429, "LIMIT");
            uploadsInFlight++;
            try {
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
            if (!identity.canAccessSoftware) fail(403, "FORBIDDEN");
            if (liveStreams.size >= 64) fail(429, "LIMIT");
            const resume = req.headers["last-event-id"];
            let after = 0;
            if (resume) {
              const [seq, signature] = resume.split(".");
              if (
                !/^\d{1,15}$/.test(seq) ||
                !equal(signature, mac(secret, identity.id + seq))
              )
                fail(400, "INVALID_CURSOR");
              after = Number(seq);
            }
            reply.hijack();
            const out = reply.raw;
            liveStreams.add(out);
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
                const events = await db.call("events", { ...base, after });
                for (const e of events) {
                  after = e.id;
                  if (
                    !out.write(
                      "id: " +
                        after +
                        "." +
                        mac(secret, identity.id + after) +
                        "\nevent: task.changed\ndata: " +
                        JSON.stringify({ taskId: e.task }) +
                        "\n\n",
                    )
                  ) {
                    out.end();
                    break;
                  }
                }
                if (!events.length) out.write(": heartbeat\n\n");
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
            return { ...accountLink, delivery };
          }
          if (id === "logout")
            reply.header("set-cookie", cookie("pm_session", "", 0));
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

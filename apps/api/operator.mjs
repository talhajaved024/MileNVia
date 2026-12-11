import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { database, installationLease, transaction } from "./database.ts";
import { snapshot, restore, verify } from "./recovery.mjs";
import { bootstrap } from "./accounts.mjs";
import { seal, unseal, base32 } from "./mfa.ts";
import { hash, token } from "./security.ts";
process.umask(0o077);
const [command, arg, destination] = process.argv.slice(2);
if (command === "restore") {
  if (!arg || !destination)
    throw Error("Supply a backup directory and a new restore directory");
  console.log(restore(resolve(arg), resolve(destination)));
} else {
  if (!process.env.DB_FILE) throw Error("DB_FILE required");
  const file = resolve(process.env.DB_FILE),
    uploads = process.env.UPLOADS_DIR ?? join(dirname(file), "uploads");
  if (command === "init") {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (existsSync(file))
      throw Error("Database exists. Use upgrade for an existing installation.");
    database(file, true).close();
  } else if (command === "upgrade" || command === "backup") {
    if (!arg) throw Error("Supply a new backup directory");
    if (command === "upgrade") {
      if (!existsSync(file))
        throw Error("Existing database required for upgrade");
      const db = database(file, () => snapshot(file, resolve(arg), uploads));
      try {
        verify(db);
      } finally {
        db.close();
      }
    } else snapshot(file, resolve(arg), uploads);
  } else {
    const db = database(file);
    try {
      if (command === "bootstrap") {
        if (!arg || !process.env.BOOTSTRAP_PASSWORD_FILE)
          throw Error("Supply CEO email and mount BOOTSTRAP_PASSWORD_FILE");
        await bootstrap(
          db,
          arg,
          readFileSync(process.env.BOOTSTRAP_PASSWORD_FILE, "utf8").replace(
            /\r?\n$/,
            "",
          ),
        );
      } else if (command === "enroll-mfa") {
        const secret = process.env.SESSION_SECRET;
        if (!secret || secret.length < 32 || !arg)
          throw Error("Email and SESSION_SECRET required");
        const u = db
          .prepare("SELECT id FROM users WHERE email=? AND active=1")
          .get(arg.trim().toLowerCase());
        if (!u) throw Error("Active account required");
        const key = randomBytes(20),
          codes = Array.from({ length: 8 }, () => token());
        // Also the recovery path for a lost authenticator: any previous factor, its recovery codes and a pending
        // self-service enrolment are replaced.
        transaction(db, () => {
          db.prepare("DELETE FROM recovery_codes WHERE user_id=?").run(u.id);
          db.prepare("DELETE FROM pending_mfa WHERE user_id=?").run(u.id);
          db.prepare(
            "INSERT OR REPLACE INTO mfa_credentials(user_id,secret) VALUES(?,?)",
          ).run(u.id, seal(key, secret));
          for (const code of codes)
            db.prepare(
              "INSERT INTO recovery_codes(user_id,digest) VALUES(?,?)",
            ).run(u.id, hash(code));
          db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
          db.prepare(
            "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) SELECT id,'enrollMfa',public_id,'local-operator',? FROM users WHERE id=?",
          ).run(Date.now(), u.id);
        });
        console.log(
          "Authenticator secret (SHA1, six digits, 30 seconds)",
          base32(key),
        );
        console.log("Single-use recovery codes\n" + codes.join("\n"));
      } else if (command === "reset-mfa") {
        // Lost authenticator and recovery codes: remove the factor so the person signs in with the password alone
        // and sets two-factor up again in Settings. Operator recovery for a CEO uses
        // enroll-mfa for that account instead.
        if (!arg) throw Error("Email required");
        const u = db
          .prepare("SELECT id,role FROM users WHERE email=? AND active=1")
          .get(arg.trim().toLowerCase());
        if (!u) throw Error("Active account required");
        if (u.role === "ceo" && process.env.NODE_ENV === "production")
          throw Error(
            "To recover a CEO authenticator as an operator, use enroll-mfa",
          );
        transaction(db, () => {
          db.prepare("DELETE FROM mfa_credentials WHERE user_id=?").run(u.id);
          db.prepare("DELETE FROM recovery_codes WHERE user_id=?").run(u.id);
          db.prepare("DELETE FROM pending_mfa WHERE user_id=?").run(u.id);
          db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
          db.prepare(
            "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) SELECT id,'resetMfa',public_id,'local-operator',? FROM users WHERE id=?",
          ).run(Date.now(), u.id);
        });
        console.log(
          "Two-factor removed. The person can set it up again in Settings.",
        );
      } else if (command === "rotate-secret") {
        if (!process.env.SESSION_SECRET || !process.env.NEW_SESSION_SECRET_FILE)
          throw Error("Set SESSION_SECRET and NEW_SESSION_SECRET_FILE");
        const previous = process.env.SESSION_SECRET;
        const replacement = readFileSync(
          process.env.NEW_SESSION_SECRET_FILE,
          "utf8",
        ).replace(/\r?\n$/, "");
        if (replacement.length < 32 || replacement === previous)
          throw Error("Supply a distinct secret of at least 32 characters");
        const lease = installationLease(file);
        try {
          transaction(db, () => {
            const credentials = db
              .prepare("SELECT user_id,secret FROM mfa_credentials")
              .all();
            const update = db.prepare(
              "UPDATE mfa_credentials SET secret=? WHERE user_id=?",
            );
            for (const credential of credentials)
              update.run(
                seal(unseal(credential.secret, previous), replacement),
                credential.user_id,
              );
            db.exec("DELETE FROM pending_mfa; DELETE FROM sessions");
            db.prepare(
              "INSERT INTO audit_logs(action,target,request_id,occurred_at) VALUES('rotateSecret','installation','local-operator',?)",
            ).run(Date.now());
          });
        } finally {
          lease.close();
        }
        console.log(
          "Rotation committed. Configure the replacement SESSION_SECRET before starting the API.",
        );
      } else if (command === "verify") {
        verify(db);
        console.log("Integrity and foreign keys verified");
      } else if (command === "revoke-sessions") {
        transaction(db, () => {
          db.exec("DELETE FROM sessions");
          db.prepare(
            "INSERT INTO audit_logs(action,target,request_id,occurred_at) VALUES('revokeSessions','installation','local-operator',?)",
          ).run(Date.now());
        });
      } else
        throw Error(
          "Commands: init, upgrade, bootstrap, enroll-mfa, reset-mfa, verify, backup, restore, revoke-sessions, rotate-secret",
        );
    } finally {
      db.close();
    }
  }
}

import { randomUUID } from "node:crypto";
import { hash, token, fail } from "./security.ts";
export function admin({
  op,
  sql,
  one,
  actor,
  ceo,
  body,
  params,
  page,
  query,
  audit,
  now,
  transaction,
  db,
  onlineUntil,
  verifiedHash,
}) {
  function roleDomain(role) {
    const row = sql(
      "SELECT domain FROM lookup_options WHERE kind='roles' AND code=?",
    ).get(role);
    if (!row) fail(400, "INVALID_ROLE");
    return row.domain;
  }
  function validSpecialty(role, specialty) {
    return sql(
      "SELECT 1 FROM lookup_options r JOIN lookup_options s ON s.domain=r.domain WHERE r.kind='roles' AND r.code=? AND json_extract(r.metadata,'$.acceptsSpecialty')=1 AND s.kind='specialties' AND s.code=?",
    ).get(role, specialty);
  }
  const userSelect =
    "SELECT id,public_id,name,active,role,domain,specialty,version,(SELECT token_hash FROM sessions WHERE user_id=users.id) presence_session,(active=0 AND password_hash='invited') pending,EXISTS(SELECT 1 FROM mfa_credentials m WHERE m.user_id=users.id) mfa FROM users WHERE 1";
  const userDto = (u) => ({
    id: u.public_id,
    name: u.name,
    active: !!u.active,
    canResendInvite: !!u.pending,
    mfaEnrolled: !!u.mfa,
    ...(u.role === "ceo"
      ? {}
      : {
          online:
            !!u.active && (onlineUntil.get(u.presence_session) ?? 0) > now,
        }),
    role: u.role,
    domain: u.domain,
    specialty: u.specialty,
    version: u.version,
  });
  const preferences = () => {
    const row = sql(
      "SELECT u.timezone,coalesce(p.theme,'system') theme,coalesce(p.density,'comfortable') density,coalesce(p.version,1) version FROM users u LEFT JOIN user_preferences p ON p.user_id=u.id WHERE u.id=?",
    ).get(actor.id);
    return { ...row };
  };
  if (op === "preferences") return preferences();
  if (op === "updatePreferences")
    return transaction(db, () => {
      if (preferences().version !== body.expectedVersion)
        fail(409, "STALE_VERSION");
      try {
        new Intl.DateTimeFormat("en", { timeZone: body.timezone });
      } catch {
        fail(400, "INVALID_TIMEZONE");
      }
      sql("UPDATE users SET timezone=? WHERE id=?").run(
        body.timezone,
        actor.id,
      );
      sql(
        "INSERT INTO user_preferences VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme,density=excluded.density,version=excluded.version",
      ).run(actor.id, body.theme, body.density, body.expectedVersion + 1);
      audit(actor.public_id);
      return preferences();
    });
  if (!ceo) fail(403, "FORBIDDEN");
  if (
    op === "resetUserFactor" &&
    (!verifiedHash ||
      sql("SELECT password_hash FROM users WHERE id=?").get(actor.id)
        .password_hash !== verifiedHash)
  )
    fail(403, "FORBIDDEN");
  if (op === "users") {
    const domain = query.domain;
    return page(
      userSelect + (domain ? " AND domain=$domain" : ""),
      "id",
      domain ? { domain } : {},
      userDto,
    );
  }
  if (op === "audit")
    return page(
      "SELECT a.id,a.public_id,u.public_id actor,a.action,a.target,a.occurred_at FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE 1",
      "a.id",
      {},
      (r) => ({
        id: r.public_id,
        actorId: r.actor,
        action: r.action,
        target: r.target,
        occurredAt: r.occurred_at,
      }),
    );
  return transaction(db, () => {
    if (op === "invite") {
      const domain = roleDomain(body.role);
      if (body.domain && domain !== body.domain)
        fail(400, "DOMAIN_ROLE_MISMATCH");
      if (body.specialty && !validSpecialty(body.role, body.specialty))
        fail(400, "INVALID_SPECIALTY");
      const id = randomUUID();
      const row = sql(
        "INSERT INTO users(public_id,email,name,role,specialty,password_hash,active,updated_at) VALUES(?,?,?,?,?,?,0,?)",
      ).run(
        id,
        body.email.trim().toLowerCase(),
        body.name,
        body.role,
        body.specialty ?? null,
        "invited",
        now,
      );
      return issueForEmail(row.lastInsertRowid, id, "invite");
    }
    const u = one(userSelect + " AND public_id=$id", { id: params.user });
    if (u.version !== body.expectedVersion) fail(409, "STALE_VERSION");
    if (op === "activate") {
      if (u.active || u.pending) fail(409, "ACCOUNT_NOT_DEACTIVATED");
      // A revoked invite has no usable password. Restore its pending state so the CEO can send a fresh link.
      sql(
        "UPDATE users SET active=(password_hash <> 'deactivated'), password_hash=CASE WHEN password_hash='deactivated' THEN 'invited' ELSE password_hash END, version=version+1,updated_at=? WHERE id=?",
      ).run(now, u.id);
      audit(u.public_id);
      return userDto(
        one(userSelect + " AND public_id=$id", { id: params.user }),
      );
    }
    if (op === "resetUserFactor") {
      // CEOs manage their own factor in Settings, or the
      // operator runs enroll-mfa. The person signs in with their password and sets two-factor up again.
      if (u.id === actor.id || u.role === "ceo") fail(409, "CEO_FACTOR");
      if (!u.active) fail(409, "INACTIVE");
      if (!u.mfa) fail(409, "NOT_ENROLLED");
      for (const table of ["mfa_credentials", "recovery_codes", "pending_mfa"])
        sql(`DELETE FROM ${table} WHERE user_id=?`).run(u.id);
      sql("DELETE FROM sessions WHERE user_id=?").run(u.id);
      sql("UPDATE users SET version=version+1,updated_at=? WHERE id=?").run(
        now,
        u.id,
      );
      audit(u.public_id);
      const { email } = sql("SELECT email FROM users WHERE id=?").get(u.id);
      return {
        ...userDto(one(userSelect + " AND public_id=$id", { id: params.user })),
        email,
      };
    }
    if (op === "resendInvite" || op === "resetToken") {
      if (op === "resendInvite" && !u.pending) fail(409, "INVITE_NOT_PENDING");
      if (op === "resetToken" && !u.active) fail(409, "INACTIVE");
      sql("UPDATE users SET version=version+1,updated_at=? WHERE id=?").run(
        now,
        u.id,
      );
      return issueForEmail(
        u.id,
        u.public_id,
        op === "resetToken" ? "reset" : "invite",
      );
    }
    if (op === "changeSpecialty") {
      if (body.specialty && !validSpecialty(u.role, body.specialty))
        fail(400, "INVALID_SPECIALTY");
      sql(
        "UPDATE users SET specialty=?,version=version+1,updated_at=? WHERE id=?",
      ).run(body.specialty, now, u.id);
      audit(u.public_id);
      return userDto(
        one(userSelect + " AND public_id=$id", { id: params.user }),
      );
    }
    if (op === "changeRole" && roleDomain(body.role) !== u.domain)
      fail(409, "DOMAIN_ROLE_LOCKED");
    if (
      op === "changeRole" &&
      body.role !== u.role &&
      [body.role, u.role].includes("bug_reporter") &&
      sql(
        "SELECT 1 FROM project_members m JOIN projects p ON p.id=m.project_id WHERE m.user_id=? AND m.removed_at IS NULL AND p.archived=0",
      ).get(u.id)
    )
      fail(409, "REMOVE_MEMBERSHIP_FIRST");
    if (!u.active) {
      if (
        op !== "deactivate" ||
        !sql("SELECT 1 FROM users WHERE id=? AND password_hash='invited'").get(
          u.id,
        )
      )
        fail(409, "INACTIVE");
      sql(
        "UPDATE users SET password_hash='deactivated',version=version+1,updated_at=? WHERE id=?",
      ).run(now, u.id);
      sql("DELETE FROM auth_tokens WHERE user_id=?").run(u.id);
      audit(u.public_id);
      return userDto(
        one(userSelect + " AND public_id=$id", { id: params.user }),
      );
    }
    if (
      u.role === "ceo" &&
      (op === "deactivate" || body.role !== "ceo") &&
      sql("SELECT count(*) n FROM users WHERE active=1 AND role='ceo'").get()
        .n <= 1
    )
      fail(409, "LAST_CEO");
    if (
      sql(
        "SELECT 1 FROM projects WHERE (owner_id=? OR team_lead_id=?) AND archived=0",
      ).get(u.id, u.id) ||
      sql(
        "SELECT 1 FROM tasks WHERE archived_at IS NULL AND state NOT IN ('done','cancelled') AND (assignee_id=? OR reviewer_id=?)",
      ).get(u.id, u.id) ||
      sql("SELECT 1 FROM marketing_brands WHERE manager_id=?").get(u.id) ||
      sql(
        "SELECT 1 FROM marketing_task_owners o JOIN marketing_tasks t ON t.id=o.task_id WHERE o.user_id=? AND t.deleted_at IS NULL AND coalesce(t.status,'') NOT IN ('completed','cancelled')",
      ).get(u.id)
    )
      fail(409, "REASSIGN_FIRST");
    sql(
      "UPDATE users SET role=?,specialty=CASE WHEN ?='bug_reporter' THEN NULL ELSE specialty END,active=?,version=version+1,updated_at=? WHERE id=?",
    ).run(
      body.role ?? u.role,
      body.role ?? u.role,
      Number(op !== "deactivate"),
      now,
      u.id,
    );
    sql("DELETE FROM active_timers WHERE user_id=?").run(u.id);
    sql("DELETE FROM sessions WHERE user_id=?").run(u.id);
    sql("DELETE FROM auth_tokens WHERE user_id=?").run(u.id);
    audit(u.public_id);
    return userDto(one(userSelect + " AND public_id=$id", { id: params.user }));
  });
  function issueForEmail(uid, id, purpose) {
    const raw = token(),
      expiresAt = now + 3600000;
    sql("DELETE FROM auth_tokens WHERE user_id=? AND purpose=?").run(
      uid,
      purpose,
    );
    sql("INSERT INTO auth_tokens VALUES(?,?,?,?,NULL)").run(
      hash(raw),
      uid,
      purpose,
      expiresAt,
    );
    audit(id);
    const { email } = sql("SELECT email FROM users WHERE id=?").get(uid);
    return { id, email, token: raw, expiresAt };
  }
}

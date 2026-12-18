import { randomUUID } from "node:crypto";
import { passwordHash, token } from "./security.ts";
import { transaction } from "./database.ts";
export const roles = [
  "ceo",
  "manager",
  "team_lead",
  "senior",
  "junior",
  "trainee",
  "bug_reporter",
  "marketing_department_manager",
  "marketing_manager",
  "marketing_contributor",
];
async function credential(role, email, password) {
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !roles.includes(role) ||
    [...password].length < 10 ||
    [...password].length > 256
  )
    throw Error("Invalid account details");
  return {
    id: randomUUID(),
    email: email.trim().toLowerCase(),
    password,
    role,
    hash: await passwordHash(password),
  };
}
function insert(db, record) {
  const { hash, ...account } = record;
  const { id, email, role } = account;
  db.prepare(
    "INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES(?,?,?,?,?,?)",
  ).run(id, email, role, role, hash, Date.now());
  return account;
}
export async function bootstrap(db, email, password) {
  const record = await credential("ceo", email, password);
  transaction(db, () => {
    if (db.prepare("SELECT 1 FROM users LIMIT 1").get())
      throw Error("Installation already has accounts");
    const user = insert(db, record);
    db.prepare(
      "INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) SELECT id,'bootstrap',public_id,'local-operator',? FROM users WHERE public_id=?",
    ).run(Date.now(), user.id);
  });
}
export async function seed(db) {
  const records = [];
  for (const role of roles)
    records.push(await credential(role, role + "@dev.invalid", token()));
  return transaction(db, () =>
    Object.fromEntries(records.map((r) => [r.role, insert(db, r)])),
  );
}

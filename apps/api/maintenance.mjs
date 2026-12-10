import { opendir, lstat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { transaction } from "./database.ts";

export function housekeeping(db, op, args) {
  if (op === "knownObject")
    return !!db
      .prepare("SELECT 1 FROM attachments WHERE object_key=?")
      .get(args.key);
  if (op === "expiredResults")
    return db
      .prepare(
        "SELECT public_id FROM jobs WHERE type='csv' AND state<>'running' AND expires_at<=? ORDER BY expires_at LIMIT 100",
      )
      .all(Date.now());
  if (op === "forgetResult")
    return db
      .prepare(
        "DELETE FROM jobs WHERE public_id=? AND type='csv' AND state<>'running' AND expires_at<=?",
      )
      .run(args.key, Date.now()).changes;
  const now = Date.now();
  transaction(db, () => {
    for (const [table, condition] of [
      ["sessions", "idle_until<=?"],
      ["replaced_sessions", "expires_at<=?"],
      ["pending_mfa", "expires_at<=?"],
      ["auth_tokens", "expires_at<=?"],
      ["idempotency_keys", "expires_at<=?"],
    ]) {
      db.prepare(
        "DELETE FROM " +
          table +
          " WHERE rowid IN(SELECT rowid FROM " +
          table +
          " WHERE " +
          condition +
          " LIMIT 500)",
      ).run(now);
    }
    db.prepare(
      "UPDATE jobs SET state='failed',updated_at=? WHERE state='queued' AND expires_at<=?",
    ).run(now, now);
  });
  db.exec("PRAGMA optimize");
  return true;
}
const keyPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function maintain(client, { uploads, results }) {
  await client.call("housekeeping");
  for (const { public_id: key } of await client.call("expiredResults")) {
    if (!keyPattern.test(key)) throw Error("Invalid result key");
    await unlink(join(results, key)).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    await client.call("forgetResult", { key });
  }
  const cutoff = Date.now() - 86400000;
  const entries = await opendir(uploads);
  for await (const entry of entries) {
    if (!entry.isFile() || !keyPattern.test(entry.name)) continue;
    const path = join(uploads, entry.name),
      stat = await lstat(path).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    if (
      stat?.isFile() &&
      stat.mtimeMs < cutoff &&
      !(await client.call("knownObject", { key: entry.name }))
    )
      await unlink(path);
  }
}

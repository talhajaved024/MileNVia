import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  copyFileSync,
  constants,
  lstatSync,
  openSync,
  readSync,
  closeSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { database, schemaMatchesMigrations } from "./database.ts";
function digest(file) {
  if (!lstatSync(file).isFile()) throw Error("Expected regular file");
  const fd = openSync(file, "r"),
    hash = createHash("sha256"),
    buf = Buffer.alloc(65536);
  try {
    let len;
    while ((len = readSync(fd, buf, 0, buf.length)) > 0)
      hash.update(buf.subarray(0, len));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
function objects(db, source, dest) {
  mkdirSync(dest, { mode: 0o700 });
  const rows = !db
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='attachments'",
    )
    .get()
    ? []
    : db
        .prepare(
          "SELECT object_key,sha256 FROM attachments ORDER BY object_key",
        )
        .all();
  for (const { object_key, sha256 } of rows) {
    if (!/^[a-f0-9-]{36}$/.test(object_key)) throw Error("Invalid object key");
    const from = join(source, object_key),
      to = join(dest, object_key);
    if (!lstatSync(from).isFile() || digest(from) !== sha256)
      throw Error("Attachment checksum mismatch");
    copyFileSync(from, to, constants.COPYFILE_EXCL);
    if (digest(to) !== sha256) throw Error("Attachment copy mismatch");
  }
  return rows;
}
export function verify(db) {
  if (
    db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").all().length
  )
    throw Error("Integrity check failed");
}
export function snapshot(
  source,
  destination,
  uploads = join(dirname(source), "uploads"),
) {
  mkdirSync(destination, { mode: 0o700 });
  const file = join(destination, "snapshot.sqlite"),
    db = database(source, false, true);
  try {
    db.prepare("VACUUM INTO ?").run(file);
  } finally {
    db.close();
  }
  const raw = new DatabaseSync(file);
  try {
    raw.exec("PRAGMA journal_mode=WAL");
  } finally {
    raw.close();
  }
  const check = database(file, false, true);
  try {
    verify(check);
    writeFileSync(
      join(destination, "objects.json"),
      JSON.stringify(objects(check, uploads, join(destination, "uploads"))),
      { flag: "wx", mode: 0o600 },
    );
  } finally {
    check.close();
  }
  writeFileSync(join(destination, "sha256"), digest(file), {
    mode: 0o600,
    flag: "wx",
  });
}
export function restore(source, destination) {
  const file = join(source, "snapshot.sqlite"),
    expected = readFileSync(join(source, "sha256"), "utf8");
  if (digest(file) !== expected) throw Error("Backup checksum mismatch");
  mkdirSync(destination, { mode: 0o700 });
  const restored = join(destination, "restored.sqlite");
  // Publish the usable database name only after its referenced objects have passed verification.
  const pending = join(destination, ".restore-pending.sqlite");
  copyFileSync(file, pending, constants.COPYFILE_EXCL);
  if (digest(pending) !== expected) throw Error("Restore checksum mismatch");
  const db = database(pending, false, true);
  try {
    if (!schemaMatchesMigrations(db))
      throw Error("Backup schema differs from its migrations");
    verify(db);
    const manifest = JSON.stringify(
      objects(db, join(source, "uploads"), join(destination, "uploads")),
    );
    if (manifest !== readFileSync(join(source, "objects.json"), "utf8"))
      throw Error("Object manifest mismatch");
  } finally {
    db.close();
  }
  renameSync(pending, restored);
  return restored;
}

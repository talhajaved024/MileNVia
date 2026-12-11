import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, lstatSync } from "node:fs";
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
// A separate SQLite file provides an OS-released installation lease across processes.
export function installationLease(file: string) {
  const lease = new DatabaseSync(file + ".lease");
  try {
    lease.exec("PRAGMA busy_timeout=0;BEGIN EXCLUSIVE");
    return lease;
  } catch (error) {
    lease.close();
    throw Error("Another API or migration holds this database installation", {
      cause: error,
    });
  }
}
const MIGRATIONS_TABLE =
  "CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT";
/**
 * True when the database holds exactly the tables, indexes, triggers and views that its recorded migrations create.
 * A restore runs this so a backup cannot carry an extra object, such as a trigger that grants a role. The
 * schema_migrations definition itself is skipped (older installs wrote it differently); its rows are checksummed.
 */
export function schemaMatchesMigrations(db: DatabaseSync) {
  const dir = new URL("../../db/migrations/", import.meta.url),
    shape = (d: DatabaseSync) =>
      JSON.stringify(
        d
          .prepare(
            "SELECT type,name,tbl_name,replace(sql,char(13),'') sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name<>'schema_migrations' ORDER BY type,name",
          )
          .all(),
      );
  const reference = new DatabaseSync(":memory:");
  try {
    reference.exec(MIGRATIONS_TABLE);
    for (const row of db
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all())
      reference.exec(
        readFileSync(new URL(String(row.version), dir), "utf8").replaceAll(
          "\r\n",
          "\n",
        ),
      );
    return shape(db) === shape(reference);
  } finally {
    reference.close();
  }
}
export function database(
  file: string,
  migrate: boolean | (() => void) = false,
  allowEarlier = false,
) {
  if (!migrate && !lstatSync(file).isFile())
    throw Error("Expected a database file");
  const db = new DatabaseSync(file);
  let lease: DatabaseSync | undefined;
  try {
    if (migrate) {
      lease = installationLease(file);
      if (typeof migrate === "function") migrate();
    }
    db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=250; PRAGMA synchronous=FULL; PRAGMA secure_delete=FAST",
    );
    if (migrate) db.exec("PRAGMA journal_mode=WAL");
    if (db.prepare("PRAGMA journal_mode").get()?.journal_mode !== "wal")
      throw Error("WAL required");
    const dir = new URL("../../db/migrations/", import.meta.url);
    const files = readdirSync(dir)
      .filter((x) => /^\d{3}-.*\.sql$/.test(x))
      .sort();
    const verify = () => {
      if (migrate) db.exec(MIGRATIONS_TABLE);
      const rows = db
        .prepare(
          "SELECT version,checksum FROM schema_migrations ORDER BY version",
        )
        .all();
      if (rows.length > files.length) throw Error("Unknown migration");
      for (const [i, name] of files.entries()) {
        const sql = readFileSync(new URL(name, dir), "utf8");
        const checksum = createHash("sha256")
          .update(sql.replaceAll("\r\n", "\n"))
          .digest("hex");
        if (rows[i]?.version === name && rows[i].checksum === checksum)
          continue;
        if (allowEarlier && !rows[i] && rows.length) break;
        if (rows[i] || !migrate) throw Error("Migration mismatch");
        db.exec(sql);
        db.prepare("INSERT INTO schema_migrations VALUES(?,?,?)").run(
          name,
          checksum,
          Date.now(),
        );
      }
    };
    if (migrate) transaction(db, verify);
    else verify();
    return db;
  } catch (error) {
    db.close();
    throw error;
  } finally {
    lease?.close();
  }
}

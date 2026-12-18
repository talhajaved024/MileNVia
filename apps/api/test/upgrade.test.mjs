import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { database } from "../database.ts";
import { snapshot, restore, verify } from "../recovery.mjs";
test("upgrade populated foundation, validate immutable backup, detect checksum drift", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "original.sqlite"),
    old = new DatabaseSync(file),
    task = randomUUID();
  const migration = readFileSync(
    new URL("../../../db/migrations/001-core.sql", import.meta.url),
    "utf8",
  );
  old.exec(
    "PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;CREATE TABLE schema_migrations(version TEXT PRIMARY KEY,checksum TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT;",
  );
  old.exec(migration);
  old
    .prepare("INSERT INTO schema_migrations VALUES(?,?,?)")
    .run(
      "001-core.sql",
      createHash("sha256")
        .update(migration.replaceAll("\r\n", "\n"))
        .digest("hex"),
      Date.now(),
    );
  old
    .prepare(
      "INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES(?,'legacy@dev.invalid','Legacy','manager','fixture',1)",
    )
    .run(randomUUID());
  old
    .prepare(
      "INSERT INTO projects(public_id,key,name,owner_id,updated_at) VALUES(?,'LEG','Legacy',1,1)",
    )
    .run(randomUUID());
  old.exec("INSERT INTO project_members VALUES(1,1,NULL)");
  old
    .prepare(
      "INSERT INTO tasks(public_id,project_id,number,title,state,reporter_id,updated_at) VALUES(?,1,1,'Pre-upgrade','active',1,1)",
    )
    .run(task);
  old.close();
  assert.throws(() => database(file), /Migration mismatch/);
  snapshot(file, join(dir, "backup"));
  const recovered = restore(join(dir, "backup"), join(dir, "restore"));
  for (const path of [file, recovered]) {
    const db = database(path, true);
    try {
      const row = db
        .prepare(
          "SELECT t.public_id,s.category,x.rank FROM tasks t JOIN task_positions x ON x.task_id=t.id JOIN workflow_statuses s ON s.id=x.status_id",
        )
        .get();
      assert.equal(row.public_id, task);
      assert.equal(row.category, "active");
      assert.equal(row.rank, 1024);
      verify(db);
      assert.equal(
        db
          .prepare(
            "SELECT count(*) n FROM task_search WHERE task_search MATCH 'upgrade'",
          )
          .get().n,
        1,
      );
    } finally {
      db.close();
    }
  }
  const tamper = database(recovered);
  tamper.exec(
    "UPDATE schema_migrations SET checksum='invalid' WHERE version='001-core.sql'",
  );
  tamper.close();
  assert.throws(() => database(recovered, true), /Migration mismatch/);
});
test("upgrade populated marketing tracker preserves ownership and recovers only evidenced creators", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  const dir = new URL("../../../db/migrations/", import.meta.url);
  function migrate(name) {
    db.exec("BEGIN");
    db.exec(readFileSync(new URL(name, dir), "utf8"));
    db.exec("COMMIT");
  }
  for (const name of readdirSync(dir)
    .sort()
    .filter((name) => name < "013"))
    migrate(name);
  db.exec(`INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES('mgr','a@example.com','Manager','marketing_manager','fixture',1),('co','b@example.com','Contributor','marketing_contributor','fixture',1);
 INSERT INTO marketing_brands(public_id,code,name,manager_id) VALUES('brand','BR','Brand',1);
 INSERT INTO marketing_tasks(public_id,brand_id,number,title,assigned_by,status) VALUES('old',1,1,'Original',1,'completed'),('untracked',1,2,'Legacy',1,NULL);
 INSERT INTO marketing_task_owners VALUES(1,2);
 INSERT INTO audit_logs(actor_id,action,target,request_id,occurred_at) VALUES(1,'marketingCreateTask','old','fixture',1);`);
  migrate("013-marketing-workflow.sql");
  assert.deepEqual(
    db
      .prepare("SELECT creator_id FROM marketing_tasks ORDER BY id")
      .all()
      .map((r) => r.creator_id),
    [1, null],
  );
  assert.equal(
    db
      .prepare(
        "SELECT t.public_id FROM marketing_task_owners o JOIN marketing_tasks t ON t.id=o.task_id",
      )
      .get().public_id,
    "old",
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("single-session migration keeps the latest live login per account", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const dir = new URL("../../../db/migrations/", import.meta.url);
    db.exec("PRAGMA foreign_keys=ON");
    for (const name of readdirSync(dir)
      .sort()
      .filter((name) => name < "014"))
      db.exec(readFileSync(new URL(name, dir), "utf8"));
    db.exec(
      "INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES('one','one@example.test','One','junior','fixture',0),('two','two@example.test','Two','senior','fixture',0)",
    );
    const add = db.prepare("INSERT INTO sessions VALUES(?,?,?,?)");
    const expiry = Date.now() + 86400000;
    add.run("older", 1, expiry, expiry);
    add.run("latest", 1, expiry, expiry);
    add.run("expired", 1, 0, expiry + 1);
    add.run("isolated", 2, expiry, expiry);
    db.exec(readFileSync(new URL("014-single-session.sql", dir), "utf8"));
    assert.deepEqual(
      db
        .prepare("SELECT token_hash FROM sessions ORDER BY user_id")
        .all()
        .map((row) => row.token_hash),
      ["latest", "isolated"],
    );
    assert.equal(
      db
        .prepare("SELECT group_concat(token_hash) ids FROM replaced_sessions")
        .get().ids,
      "older",
    );
    assert.throws(() => add.run("another", 1, expiry, expiry), /UNIQUE/);
  } finally {
    db.close();
  }
});

test("019 assigns only eligible open reports and preserves event references", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const dir = new URL("../../../db/migrations/", import.meta.url);
  function migrate(name) {
    db.exec("BEGIN");
    db.exec(readFileSync(new URL(name, dir), "utf8"));
    db.exec("COMMIT");
  }
  for (const name of readdirSync(dir)
    .sort()
    .filter((n) => n < "019"))
    migrate(name);
  db.exec(`INSERT INTO users(public_id,email,name,role,password_hash,updated_at) VALUES
  ('mgr','a@example.test','Manager','manager','fixture',1),('rep','b@example.test','Reporter','bug_reporter','fixture',1),('old','c@example.test','Removed','bug_reporter','fixture',1);
  INSERT INTO projects(public_id,key,name,owner_id,updated_at) VALUES('app','APP','Application',1,1);
  INSERT INTO project_members(project_id,user_id,removed_at) VALUES(1,1,NULL),(1,2,NULL),(1,3,10);
  INSERT INTO tasks(public_id,project_id,number,title,type,reporter_id,assignee_id,state,updated_at) VALUES
  ('a',1,1,'Open','bug',2,NULL,'backlog',1),('b',1,2,'Assigned','bug',2,1,'active',1),
  ('c',1,3,'Closed','bug',2,NULL,'done',1),('d',1,4,'Removed','bug',3,NULL,'todo',1);
  INSERT INTO bug_reports(task_id,feature,title,created_at) SELECT id,'Cart',title,1 FROM tasks;
  INSERT INTO task_events(task_id,actor_id,event_type,state,occurred_at) VALUES(1,2,'reportBug','backlog',1);
  INSERT INTO notifications(recipient_id,event_id) VALUES(1,1);`);
  const old = db.prepare("SELECT public_id FROM task_events").get();
  migrate("019-bug-workflow.sql");
  assert.deepEqual(
    db
      .prepare("SELECT assignee_id FROM tasks ORDER BY id")
      .all()
      .map((x) => x.assignee_id),
    [2, 1, null, null],
  );
  assert.deepEqual(
    db
      .prepare(
        "SELECT e.public_id FROM notifications n JOIN task_events e ON e.id=n.event_id JOIN outbox o ON o.event_id=e.id",
      )
      .get(),
    old,
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
test("016 retains account sessions, specialties and legacy attachments", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const dir = new URL("../../../db/migrations/", import.meta.url);
    db.exec("PRAGMA foreign_keys=ON");
    for (const name of readdirSync(dir)
      .sort()
      .filter((n) => n < "016"))
      db.exec(readFileSync(new URL(name, dir), "utf8"));
    db.exec(
      "INSERT INTO users(public_id,email,name,role,password_hash,updated_at,specialty) VALUES('mgr','a@example.test','Manager','manager','fixture',1,'frontend'); INSERT INTO sessions VALUES('session',1,1,2); INSERT INTO projects(public_id,key,name,owner_id,updated_at) VALUES('app','APP','Application',1,1); INSERT INTO project_members(project_id,user_id) VALUES(1,1); INSERT INTO tasks(public_id,project_id,number,title,reporter_id,updated_at) VALUES('bug',1,1,'Existing',1,1); INSERT INTO attachments VALUES(1,'file',1,1,'key','file.txt',10,'digest',1)",
    );
    db.exec("BEGIN");
    db.exec(readFileSync(new URL("016-bug-reporters.sql", dir), "utf8"));
    db.exec("COMMIT");
    assert.deepEqual(
      {
        ...db
          .prepare(
            "SELECT u.specialty,s.token_hash,a.content_type,a.object_key FROM attachments a JOIN users u ON a.uploaded_by=u.id JOIN sessions s ON s.user_id=u.id",
          )
          .get(),
      },
      {
        specialty: "frontend",
        token_hash: "session",
        content_type: "text/plain",
        object_key: "key",
      },
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});

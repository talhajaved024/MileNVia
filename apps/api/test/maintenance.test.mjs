import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { database, installationLease } from "../database.ts";
import { maintain, housekeeping } from "../maintenance.mjs";
import { seed } from "../accounts.mjs";
test("housekeeping expires only eligible records and private files; installation lease blocks migrations", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pm-upkeep-")),
    file = join(dir, "db.sqlite"),
    db = database(file, true);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const lease = installationLease(file);
  try {
    assert.throws(() => database(file, true), /holds this database/);
  } finally {
    lease.close();
  }
  await seed(db);
  const uploads = join(dir, "uploads"),
    results = join(dir, "results");
  mkdirSync(uploads);
  mkdirSync(results);
  const expired = randomUUID(),
    fresh = randomUUID(),
    orphan = randomUUID();
  const job = db.prepare(
    "INSERT INTO jobs(public_id,requester_id,type,state,created_at,updated_at,expires_at) VALUES(?,1,'csv','done',0,0,?)",
  );
  job.run(expired, 0);
  job.run(fresh, Date.now() + 3600000);
  writeFileSync(join(results, expired), "old");
  writeFileSync(join(results, fresh), "fresh");
  writeFileSync(join(uploads, orphan), "old");
  utimesSync(join(uploads, orphan), new Date(0), new Date(0));
  db.prepare("INSERT INTO sessions VALUES('expired',1,0,0)").run();
  await maintain(
    { call: (op, args) => housekeeping(db, op, args) },
    { uploads, results },
  );
  assert.equal(existsSync(join(uploads, orphan)), false);
  assert.equal(existsSync(join(results, expired)), false);
  assert.ok(existsSync(join(results, fresh)));
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM jobs").get().n, 1);
});

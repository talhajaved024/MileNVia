import { mkdir, readdir, rm, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { closeDueBugs } from "./bug-workflow.mjs";
import { maintain } from "./maintenance.mjs";
export function jobStep(db, op, arg) {
  const now = Date.now();
  if (op === "closeDueBugs") return closeDueBugs(db, now);
  if (op === "resetJobs") {
    db.exec("UPDATE jobs SET state='failed' WHERE state='running'");
    return true;
  }
  if (op === "claimJob")
    return db
      .prepare(
        "UPDATE jobs SET state='running',attempts=attempts+1,updated_at=? WHERE id=(SELECT id FROM jobs WHERE state='queued' AND expires_at>? ORDER BY id LIMIT 1) RETURNING id,public_id,type,project_id,requester_id,visibility_version",
      )
      .get(now, now);
  if (op === "finishJob") {
    db.prepare(
      "UPDATE jobs SET state=?,updated_at=? WHERE id=? AND state='running'",
    ).run(arg.ok ? "done" : "failed", now, arg.id);
    return true;
  }
}
const jobFolder =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Keep the newest API-made backups only. Nightly and pre-update backups (other names) belong to the host scripts.
async function pruneBackups(backups, keep = 5) {
  const folders = [];
  for (const entry of await readdir(backups, { withFileTypes: true }))
    if (entry.isDirectory() && jobFolder.test(entry.name))
      folders.push({
        path: join(backups, entry.name),
        time: (await stat(join(backups, entry.name))).mtimeMs,
      });
  folders.sort((a, b) => b.time - a.time);
  for (const old of folders.slice(keep))
    await rm(old.path, { recursive: true, force: true });
}
export async function startJobs(client, { file, uploads, backups, results }) {
  await client.call("resetJobs");
  let running = null,
    stopping = false,
    nextBugCheck = 0,
    nextMaintenance = Date.now() + 300000;
  async function perform() {
    if (Date.now() >= nextBugCheck) {
      const count = await client.call("closeDueBugs");
      nextBugCheck = Date.now() + (count === 100 ? 0 : 10000);
    }
    if (Date.now() >= nextMaintenance) {
      nextMaintenance = Date.now() + 300000;
      await maintain(client, { uploads, results });
    }
    const job = await client.call("claimJob");
    if (!job) return;
    let ok = false;
    try {
      if (job.type === "backup") {
        await mkdir(backups, { recursive: true, mode: 0o700 });
        await new Promise((resolve, reject) => {
          const worker = new Worker(
            new URL("./snapshot-worker.mjs", import.meta.url),
            {
              workerData: {
                file,
                uploads,
                directory: join(backups, job.public_id),
              },
            },
          );
          worker.on("error", reject);
          worker.on("exit", (code) =>
            code ? reject(Error("Snapshot failed")) : resolve(),
          );
        });
      } else {
        await mkdir(results, { recursive: true, mode: 0o700 });
        await new Promise((resolve, reject) => {
          const worker = new Worker(
            new URL("./export-worker.mjs", import.meta.url),
            {
              workerData: {
                file,
                job,
                destination: join(results, job.public_id),
              },
            },
          );
          worker.on("error", reject);
          worker.on("exit", (code) =>
            code ? reject(Error("Export failed")) : resolve(),
          );
        });
      }
      ok = true;
      if (job.type === "backup") await pruneBackups(backups).catch(() => {});
    } catch {
      if (job.type === "csv")
        await unlink(join(results, job.public_id)).catch(() => {});
      // A snapshot that failed part-way is unusable; do not leave it filling the disk.
      else if (jobFolder.test(job.public_id))
        await rm(join(backups, job.public_id), {
          recursive: true,
          force: true,
        }).catch(() => {});
    }
    await client.call("finishJob", { id: job.id, ok });
  }
  const timer = setInterval(() => {
    if (!running && !stopping)
      running = perform()
        .catch(() => {})
        .finally(() => {
          running = null;
        });
  }, 500).unref();
  return async () => {
    stopping = true;
    clearInterval(timer);
    await running;
  };
}

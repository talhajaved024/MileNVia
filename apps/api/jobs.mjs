import { mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { maintain } from "./maintenance.mjs";
export function jobStep(db, op, arg) {
  const now = Date.now();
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
export async function startJobs(client, { file, uploads, backups, results }) {
  await client.call("resetJobs");
  let running = null,
    stopping = false,
    nextMaintenance = Date.now() + 300000;
  async function perform() {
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
    } catch {
      if (job.type === "csv")
        await unlink(join(results, job.public_id)).catch(() => {});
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

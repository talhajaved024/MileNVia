import { workerData, parentPort } from "node:worker_threads";
import { database, installationLease } from "./database.ts";
import { housekeeping } from "./maintenance.mjs";
import { jobStep } from "./jobs.mjs";
import { domain } from "./domain.mjs";
const lease = installationLease(workerData.file),
  db = database(workerData.file);
const zones = new Map();
db.function("pm_today", (zone) => {
  if (!zones.has(zone))
    zones.set(
      zone,
      new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }),
    );
  return zones.get(zone).format(new Date());
});
const execute = domain(db, workerData.secret);
parentPort.on("message", ({ id, operation, args, sent }) => {
  try {
    if (operation === "close") {
      db.close();
      lease.close();
      parentPort.postMessage({ id, result: true });
      parentPort.close();
      return;
    }
    const begin = performance.timeOrigin + performance.now();
    const result = [
      "housekeeping",
      "expiredResults",
      "forgetResult",
      "knownObject",
    ].includes(operation)
      ? housekeeping(db, operation, args)
      : ["resetJobs", "claimJob", "finishJob", "closeDueBugs"].includes(
            operation,
          )
        ? jobStep(db, operation, args)
        : execute(operation, args);
    parentPort.postMessage({
      id,
      result,
      waitMs: begin - sent,
      workMs: performance.timeOrigin + performance.now() - begin,
    });
  } catch (e) {
    const sqlite = e.errcode & 255;
    const status =
      e.status ?? (sqlite === 19 ? 409 : [5, 6].includes(sqlite) ? 503 : 500);
    parentPort.postMessage({
      id,
      status,
      code: e.status
        ? e.code
        : { 409: "CONFLICT", 503: "BUSY", 500: "INTERNAL" }[status],
    });
  }
});

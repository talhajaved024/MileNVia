import { performance, createHistogram } from "node:perf_hooks";
import { Worker } from "node:worker_threads";
import { fail } from "./security.ts";
export function workerClient(config) {
  const worker = new Worker(new URL("./worker.mjs", import.meta.url), {
    workerData: config,
  });
  const queue = createHistogram(),
    execution = createHistogram();
  let peak = 0;
  let sequence = 0,
    dead = false;
  const pending = new Map();
  function stopped() {
    dead = true;
    for (const { reject } of pending.values())
      reject(Object.assign(Error("BUSY"), { status: 503 }));
    pending.clear();
  }
  worker.on("error", stopped).on("exit", stopped);
  worker.on("message", ({ id, result, status, code, waitMs, workMs }) => {
    const promise = pending.get(id);
    if (!promise) return;
    pending.delete(id);
    if (waitMs !== undefined) {
      queue.record(Math.max(1, Math.round(waitMs * 1000)));
      execution.record(Math.max(1, Math.round(workMs * 1000)));
    }
    if (status) promise.reject(Object.assign(Error(code), { status, code }));
    else promise.resolve(result);
  });
  function call(operation, args) {
    if (dead || pending.size >= 128) fail(503, "BUSY");
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      peak = Math.max(peak, pending.size);
      worker.postMessage({
        id,
        operation,
        args,
        sent: performance.timeOrigin + performance.now(),
      });
    });
  }
  return {
    call,
    metrics: () => ({
      queueP95Ms: queue.percentile(95) / 1000,
      serviceP95Ms: execution.percentile(95) / 1000,
      peakPending: peak,
    }),
    close: async () => {
      if (!dead) {
        try {
          await call("close");
        } finally {
          await worker.terminate();
        }
      }
    },
  };
}

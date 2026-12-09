import { workerData } from "node:worker_threads";
import { snapshot } from "./recovery.mjs";
snapshot(workerData.file, workerData.directory, workerData.uploads);

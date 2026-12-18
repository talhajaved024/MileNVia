import { TASK_FILE_MAX_BYTES } from "./upload-limits.mjs";
import busboy from "busboy";
import { createWriteStream, constants } from "node:fs";
import { mkdir, unlink, lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { fail } from "./security.ts";
export async function receive(stream, headers, dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const key = randomUUID(),
    file = join(dir, key);
  let parser;
  try {
    parser = busboy({
      headers,
      preservePath: true,
      limits: {
        files: 1,
        fields: 0,
        parts: 2,
        fileSize: TASK_FILE_MAX_BYTES + 1,
        headerPairs: 16,
      },
    });
  } catch {
    fail(400, "INVALID_MULTIPART");
  }
  let part = null,
    problem = null,
    metadata = null;
  for (const event of ["filesLimit", "fieldsLimit", "partsLimit"])
    parser.on(event, () => {
      problem = 400;
    });
  parser.on("file", (field, input, info) => {
    if (
      field !== "file" ||
      info.mimeType !== "text/plain" ||
      !/^([A-Za-z0-9 _-]{1,100})\.txt$/i.test(info.filename)
    ) {
      problem = 400;
      input.resume();
      return;
    }
    const hash = createHash("sha256"),
      decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    const inspect = new Transform({
      transform(chunk, enc, cb) {
        size += chunk.length;
        try {
          const text = decoder.decode(chunk, { stream: true });
          if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/u.test(text))
            problem = 400;
        } catch {
          problem = 400;
        }
        if (size > TASK_FILE_MAX_BYTES) problem = 413;
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    part = pipeline(
      input,
      inspect,
      createWriteStream(file, { flags: "wx", mode: 0o600, flush: true }),
    )
      .then(() => {
        try {
          decoder.decode();
        } catch {
          problem = 400;
        }
        if (!size) problem = 400;
        if (input.truncated) problem = 413;
        metadata = {
          key,
          name: info.filename,
          size,
          digest: hash.digest("hex"),
        };
      })
      .catch(() => {
        problem = 500;
      });
  });
  try {
    let received = 0;
    const bound = new Transform({
      transform(chunk, enc, cb) {
        received += chunk.length;
        if (received > TASK_FILE_MAX_BYTES + 16384) {
          problem = 413;
          cb(Error("size"));
        } else cb(null, chunk);
      },
    });
    await pipeline(stream, bound, parser);
    await part;
    if (problem || !metadata) fail(problem ?? 400, "INVALID_FILE");
    if (process.platform !== "win32") {
      const directory = await open(dir, constants.O_RDONLY);
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
    return metadata;
  } catch (e) {
    parser.destroy();
    await part;
    await unlink(file).catch(() => {});
    fail(problem ?? 400, "INVALID_FILE");
  }
}
export async function readObject(dir, key) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key))
    fail(404, "NOT_FOUND");
  const path = join(dir, key);
  let handle;
  try {
    const before = await lstat(path);
    if (!before.isFile()) fail(404, "NOT_FOUND");
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const after = await handle.stat();
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino)
      fail(404, "NOT_FOUND");
    return handle.createReadStream();
  } catch (e) {
    await handle?.close();
    if (["ENOENT", "ELOOP"].includes(e.code)) fail(404, "NOT_FOUND");
    throw e;
  }
}

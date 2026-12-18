import { BUG_FILE_MAX_BYTES } from "./upload-limits.mjs";
import busboy from "busboy";
import sharp from "sharp";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fail } from "./security.ts";

const limit = BUG_FILE_MAX_BYTES + 1;
const digest = (data) => createHash("sha256").update(data).digest("hex");
async function validate(data, info) {
  const mime = info.mimeType;
  if (!data.length || /[\\/\x00-\x1f]/.test(info.filename ?? ""))
    fail(400, "INVALID_FILE");
  if (mime === "text/plain" && /\.txt$/i.test(info.filename)) {
    let text;
    try {
      text = new TextDecoder("utf8", { fatal: true }).decode(data);
    } catch {
      fail(400, "INVALID_FILE");
    }
    if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
      fail(400, "INVALID_FILE");
    return { data, name: "snippet.txt" };
  }
  const png =
    mime === "image/png" &&
    /\.png$/i.test(info.filename) &&
    data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const jpeg =
    mime === "image/jpeg" &&
    /\.jpe?g$/i.test(info.filename) &&
    data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
  if (!png && !jpeg) fail(400, "INVALID_FILE");
  // Decode only raster screenshots and discard metadata, original filenames and trailing bytes.
  try {
    const image = sharp(data, {
      limitInputPixels: 16_777_216,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (
      (metadata.pages ?? 1) !== 1 ||
      metadata.format !== (png ? "png" : "jpeg")
    )
      fail(400, "INVALID_FILE");
    image.autoOrient().timeout({ seconds: 8 });
    return {
      data: await (png ? image.png() : image.jpeg({ quality: 90 })).toBuffer(),
      name: png ? "screenshot.png" : "screenshot.jpg",
    };
  } catch {
    fail(400, "INVALID_FILE");
  }
}

export async function receiveBug(stream, headers, dir, schema) {
  let parser;
  try {
    parser = busboy({
      headers,
      preservePath: true,
      limits: {
        fields: 3,
        files: 1,
        parts: 5,
        fileSize: limit,
        fieldSize: 16001,
      },
    });
  } catch {
    fail(400, "INVALID_MULTIPART");
  }
  const body = {},
    chunks = [];
  let invalid = false,
    tooLarge = false,
    info,
    bytes = 0;
  for (const ev of ["fieldsLimit", "partsLimit", "filesLimit"])
    parser.on(ev, () => {
      invalid = true;
    });
  parser.on("field", (name, value, details) => {
    if (
      !schema.required.includes(name) ||
      Object.hasOwn(body, name) ||
      details.valueTruncated ||
      !value.trim() ||
      [...value].length > schema.properties[name].maxLength ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ||
      (name !== "description" && /[\r\n]/.test(value))
    )
      invalid = true;
    else body[name] = value.trim();
  });
  parser.on("file", (name, input, meta) => {
    if (name !== "file") invalid = true;
    info = meta;
    input.on("limit", () => {
      tooLarge = true;
    });
    input.on("error", () => {
      invalid = true;
    });
    input.on("data", (chunk) => chunks.push(chunk));
  });
  const bound = new Transform({
    transform(chunk, enc, cb) {
      bytes += chunk.length;
      if (bytes > limit + 32768) {
        tooLarge = true;
        cb(Error("size"));
      } else cb(null, chunk);
    },
  });
  try {
    await pipeline(stream, bound, parser);
  } catch {
    invalid = true;
  }
  if (tooLarge) fail(413, "INVALID_FILE");
  if (invalid || schema.required.some((k) => !Object.hasOwn(body, k)))
    fail(400, "INVALID_MULTIPART");
  if (!info) return { body };
  const raw = Buffer.concat(chunks);
  const { data, name } = await validate(raw, info);
  if (data.length >= limit) fail(413, "INVALID_FILE");
  const key = randomUUID(),
    path = join(dir, key);
  const handle = await open(path, "wx", 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (process.platform !== "win32") {
      const directory = await open(dir, "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
  } catch (error) {
    await unlink(path).catch(() => {});
    throw error;
  }
  return {
    body,
    file: {
      key,
      name,
      contentType: info.mimeType,
      size: data.length,
      digest: digest(data),
      sourceDigest: digest(raw),
    },
  };
}

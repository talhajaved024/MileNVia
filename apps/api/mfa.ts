import type { DatabaseSync } from "node:sqlite";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { equal, fail, hash } from "./security.ts";
const encryptionKey = (secret: string) =>
  createHash("sha256")
    .update("pm-totp/v1/" + secret)
    .digest();
export function seal(key: Buffer, secret: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(key), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted]
    .map((b) => b.toString("hex"))
    .join(".");
}
export function unseal(record: string, secret: string) {
  const [iv, tag, cipher] = record.split(".").map((s) => Buffer.from(s, "hex"));
  const d = createDecipheriv("aes-256-gcm", encryptionKey(secret), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(cipher), d.final()]);
}
export function totp(key: Buffer, step: number) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", key).update(bytes).digest(),
    offset = digest[19] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}
export function verifyFactor(
  db: DatabaseSync,
  uid: number,
  secret: string,
  otp: unknown,
  required: boolean,
  now: number,
) {
  const record = db
    .prepare("SELECT secret,last_step FROM mfa_credentials WHERE user_id=?")
    .get(uid);
  if (!record) {
    if (required) fail(401, "UNAUTHENTICATED");
    return;
  }
  if (typeof record.secret !== "string" || typeof record.last_step !== "number")
    throw Error("Invalid MFA credential");
  if (typeof otp !== "string") fail(401, "MFA_REQUIRED");
  if (/^\d{6}$/.test(otp)) {
    const key = unseal(record.secret, secret),
      step = Math.floor(now / 30000);
    for (const n of [step, step - 1, step + 1])
      if (n > record.last_step && equal(otp, totp(key, n))) {
        db.prepare(
          "UPDATE mfa_credentials SET last_step=? WHERE user_id=?",
        ).run(n, uid);
        return;
      }
  } else if (
    db
      .prepare(
        "UPDATE recovery_codes SET consumed_at=? WHERE user_id=? AND digest=? AND consumed_at IS NULL",
      )
      .run(now, uid, hash(otp)).changes === 1
  )
    return;
  // Only reached after the password was verified, so naming the factor reveals nothing a wrong password would not.
  fail(401, "INVALID_FACTOR");
}
export function base32(bytes: Uint8Array) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let value = 0,
    bits = 0,
    out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(value >>> bits) & 31];
    }
  }
  return bits ? out + alphabet[(value << (5 - bits)) & 31] : out;
}

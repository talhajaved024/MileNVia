import {
  argon2,
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
const derive = promisify(argon2);
export const token = () => randomBytes(32).toString("base64url");
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const mac = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest("base64url");
export function equal(a: unknown, b: unknown) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
  );
}
const phcPrefix = "$argon2id$v=19$m=19456,t=2,p=1$";
function derivePassword(password: string, salt: Buffer) {
  return derive("argon2id", {
    message: password,
    nonce: salt,
    parallelism: 1,
    tagLength: 32,
    memory: 19456,
    passes: 2,
  });
}
export async function passwordHash(password: string) {
  const salt = randomBytes(16),
    key = await derivePassword(password, salt);
  return (
    phcPrefix +
    salt.toString("base64").replace(/=+$/, "") +
    "$" +
    key.toString("base64").replace(/=+$/, "")
  );
}
export async function matchesPassword(password: string, stored: string) {
  if (/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(stored)) {
    const [salt, digest] = stored.split(".");
    return timingSafeEqual(
      await derivePassword(password, Buffer.from(salt, "hex")),
      Buffer.from(digest, "hex"),
    );
  }
  if (!stored.startsWith(phcPrefix)) return false;
  const fields = stored.slice(phcPrefix.length).split("$");
  if (
    fields.length !== 2 ||
    !/^[a-zA-Z0-9+/]{22}$/.test(fields[0]) ||
    !/^[a-zA-Z0-9+/]{43}$/.test(fields[1])
  )
    return false;
  return timingSafeEqual(
    await derivePassword(password, Buffer.from(fields[0], "base64")),
    Buffer.from(fields[1], "base64"),
  );
}
export function fail(status: number, code: string): never {
  throw Object.assign(Error(code), { status, code });
}

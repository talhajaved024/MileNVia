import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
const lock = JSON.parse(readFileSync("package-lock.json"));
let registryPackages = 0;
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path.includes("node_modules/") || pkg.link) continue;
  if (pkg.inBundle) {
    const parent =
      lock.packages[path.slice(0, path.lastIndexOf("/node_modules/"))];
    assert.ok(parent?.integrity, "Missing enclosing bundle: " + path);
    continue;
  }
  assert.ok(
    pkg.resolved &&
      new URL(pkg.resolved).origin === "https://registry.npmjs.org",
    "Unexpected dependency source: " + path,
  );
  assert.match(
    pkg.integrity ?? "",
    /^sha(512|384|256)-/,
    "Missing strong registry integrity: " + path,
  );
  registryPackages++;
}
const rules = {
  privateKey: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/,
  githubToken:
    /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/,
  npmToken: /\bnpm_[A-Za-z0-9]{36,}\b/,
  awsKey: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
};
let scanned = 0;
function scan(path) {
  scanned++;
  const body = readFileSync(path, "utf8");
  for (const [rule, pattern] of Object.entries(rules))
    assert.ok(!pattern.test(body), rule + " match in " + path);
}
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink() || entry.name === "node_modules") continue;
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile()) scan(path);
  }
}
for (const dir of [
  "apps/api",
  "packages/contracts",
  "db",
  "infra",
  "scripts",
  ".github",
  "docs/backend",
])
  walk(dir);
for (const path of [
  ".env.example",
  "compose.yaml",
  "package.json",
  "README.md",
])
  scan(path);
console.log(
  "Verified registry integrity metadata for " +
    registryPackages +
    " locked dependencies; checked " +
    scanned +
    " release inputs for " +
    Object.keys(rules).length +
    " credential formats.",
);

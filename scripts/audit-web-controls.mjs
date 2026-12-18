// Read-only inventory of explicitly authored controls. Library internals and computed props are outside this scan.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../apps/web/src/", import.meta.url));
const counts = new Map();
let remaining = 0;
function inspect(path) {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  function record(node, kind, blocking) {
    const line =
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    console.log(relative(root, path) + ":" + line + " " + kind);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    if (blocking) remaining++;
  }
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (["select", "datalist"].includes(tag)) record(node, tag, true);
      if (tag === "Select")
        record(node, "Select usage (inspect implementation)", false);
      const attr = node.attributes.properties.find(
        (p) => ts.isJsxAttribute(p) && p.name.getText(source) === "type",
      )?.initializer;
      const literal = attr && ts.isJsxExpression(attr) ? attr.expression : attr;
      if (literal && ts.isStringLiteralLike(literal)) {
        const kind = literal.text;
        if (
          ["date", "datetime-local", "time", "month", "week", "color"].includes(
            kind,
          )
        )
          record(node, kind, true);
        if (["checkbox", "radio", "file", "range"].includes(kind))
          record(node, kind, false);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
function scan(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (
      entry.isDirectory() &&
      !["test", "__tests__", "dev"].includes(entry.name)
    )
      scan(path);
    if (
      entry.isFile() &&
      /\.[jt]sx$/.test(entry.name) &&
      !/\.(test|spec)\.[jt]sx$/.test(entry.name)
    )
      inspect(path);
  }
}
scan(root);
console.table(Object.fromEntries(counts));
console.log(remaining + " literal browser picker sites to review");
if (process.argv.includes("--check") && remaining) process.exitCode = 1;

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv from "ajv/dist/2020.js";
import formats from "ajv-formats";
const contract = JSON.parse(
  readFileSync(
    new URL("../../../packages/contracts/openapi.yaml", import.meta.url),
  ),
);
const ajv = new Ajv({ strict: false, allErrors: true });
formats(ajv);
ajv.addSchema({ $id: "urn:pm:api", components: contract.components });
const validators = new Map();
const routes = Object.entries(contract.paths)
  .map(([template, methods]) => ({
    pattern: new RegExp("^" + template.replace(/\{\w+\}/g, "[^/]+") + "$"),
    methods,
  }))
  .sort(
    (a, b) =>
      a.pattern.source.includes("[^/") - b.pattern.source.includes("[^/"),
  );
export function assertSchema(schema, value) {
  const name = schema.$ref;
  if (!validators.has(name))
    validators.set(name, ajv.compile({ $ref: "urn:pm:api" + name }));
  const validate = validators.get(name);
  assert.ok(validate(value), name + " " + ajv.errorsText(validate.errors));
  return value;
}
export function contractResponse(method, path, res) {
  const op = routes.find(
    (r) =>
      r.pattern.test(path.split("?")[0]) && r.methods[method.toLowerCase()],
  )?.methods[method.toLowerCase()];
  assert.ok(op, method + " " + path);
  const response = op.responses[res.statusCode] ?? op.responses.default;
  assert.ok(response, op.operationId + " " + res.statusCode);
  return assertSchema(response.content["application/json"].schema, res.json());
}

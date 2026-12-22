import assert from "node:assert/strict";
import { parse } from "acorn";

const fields = new Map([
  ["getMonth", "month"],
  ["getDate", "day"],
  ["getFullYear", "year"],
]);

function inspect(source, fixed = false) {
  assert.equal(typeof source, "string");
  const { body } = parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
  });
  const fn = body[0]?.declaration;
  assert(body.length === 1 && body[0].type === "ExportNamedDeclaration");
  assert(fn?.type === "FunctionDeclaration" && !fn.async && !fn.generator);
  assert(
    fn.id.name !== "Date" &&
      fn.params.length === 1 &&
      fn.params[0].name === "iso",
  );
  const [statement] = fn.body.body;
  assert(fn.body.body.length === 1 && statement.type === "ReturnStatement");
  const { start, end } = statement.argument;
  const before = source.slice(start, end);
  const utc = fixed ?? before.startsWith("new Date(iso).getUTC");
  const getter = [...fields.keys()].find(
    (key) =>
      before ===
      "new Date(iso)." + (utc ? "getUTC" + key.slice(3) : key) + "()",
  );
  assert.match(fn.id.name, /^[a-zA-Z_$][a-zA-Z0-9_$]*$/);
  assert(fn.id.name !== "then" && fn.id.name !== "iso");
  assert(getter, "Expected one local calendar projection");
  return {
    name: fn.id.name,
    getter,
    field: fields.get(getter),
    before,
    start,
    utc,
  };
}

export function usesUTC(source) {
  return inspect(source, null).utc;
}

export function projectionSource(source, fixed = false) {
  const { name, getter, field } = inspect(source, fixed);
  return { name, getter, field };
}

export function requestFix(source, failure, ask) {
  const { getter, field, before, start } = inspect(source);
  const { expected, actual, zone } = failure;
  assert(
    Number.isFinite(expected) && Number.isFinite(actual) && expected !== actual,
  );
  assert(typeof zone === "string" && zone.length > 0);
  const prompt = [
    `No tools. Correct this generic JavaScript ${field} projection to use UTC: ${before}`,
    `Failing observation: ${JSON.stringify({ expected, actual, zone })}`,
    'Return only a JSON object with one key "expression" containing the complete',
    "corrected JavaScript expression, or HOLD if uncertain.",
  ].join("\n");
  const answer = ask(prompt);
  assert.equal(typeof answer, "string");
  const response = JSON.parse(answer);
  const after = response?.expression;
  assert.deepEqual(
    response,
    { expression: "new Date(iso).getUTC" + getter.slice(3) + "()" },
    "Unsafe or unsupported repair",
  );
  return {
    before,
    after,
    source:
      source.slice(0, start) + after + source.slice(start + before.length),
  };
}

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parse } from "acorn";

export const revision = "ee2995cbc65bc5876aa5ab73830e3c1c3942f423";
export const upstream = "f2d5290d284379c5266543a1dc37ec5de6fd428c";
export const digest = (source) =>
  createHash("sha256").update(source).digest("hex");

// Reviewed public strftime 0.10.3. Unsupported versions must fail closed.
export function locate(source, finding) {
  assert.equal(
    digest(source),
    "6f4f914014b9dad13e76fc161d6d3e5dfeff7e92d17ad411f09e7db962435dce",
  );
  assert(
    finding.field === "j" &&
      finding.api === "default.utc()" &&
      finding.entry === "strftime.js",
  );
  assert.equal(finding.possibleLines.length, 1);
  const [start, end] = finding.possibleLines[0];
  const lines = source.split("\n");
  assert.equal(lines[start - 1].trim(), "case 106:");
  assert.equal(lines[end - 1].trim(), "break;");
  const calculation = lines
    .slice(start, end - 2)
    .map((l) => l.trim())
    .join("\n");
  assert(calculation.includes("Math.ceil("));
  return { lines, start, calculation };
}
export function promptFor(site, example) {
  return [
    "No tools. Repair the following JavaScript day-of-year calculation for a strftime formatter.",
    site.calculation,
    JSON.stringify(example),
    "Count calendar days from 1, including exactly midnight. The formatter has selected the civil date. DST must not change the ordinal. Preserve years 0 to 99.",
    "Supply a JSON object only. Keys current, start, ordinal. Each value must be a single JavaScript expression, without semicolons.",
    "current and start should give UTC midnight timestamps for this date and January 1. Use new Date(0).setUTCFullYear with three arguments. The civil date inputs are named year, month, day (zero-based month).",
    "ordinal should compute the one-based result using the names current and start and the decimal number of milliseconds per day. If uncertain reply HOLD.",
  ].join("\n");
}

// The model never supplies a script. Only these side-effect-free expressions
// are allowed. Validate the AST before assembling the replacement.
function tree(code) {
  assert(typeof code === "string" && code.length <= 140);
  const node = parse("(" + code + "\n)", { ecmaVersion: 2022 });
  assert.equal(node.body.length, 1);
  return JSON.stringify(node.body[0].expression, (key, value) =>
    ["start", "end", "raw"].includes(key) ? undefined : value,
  );
}
function allow(answer, expressions) {
  const expected = tree(answer);
  const selected = expressions.find(
    (expression) => tree(expression) === expected,
  );
  assert(selected, "Unexpected calendar expression");
  return selected;
}
export function decode(answer) {
  const reply = JSON.parse(answer);
  assert.deepEqual(
    Object.keys(reply).sort((a, b) => a.localeCompare(b)),
    ["current", "ordinal", "start"],
  );
  const current = allow(reply.current, [
    "new Date(0).setUTCFullYear(year, month, day)",
  ]);
  const start = allow(reply.start, ["new Date(0).setUTCFullYear(year, 0, 1)"]);
  const ordinal = allow(reply.ordinal, [
    "1 + (current - start) / 86400000",
    "(current - start) / 86400000 + 1",
  ]);
  return { current, start, ordinal };
}
export function helper(expressions) {
  const { current, start, ordinal } = decode(JSON.stringify(expressions));
  return [
    "function calendarOrdinal(year, month, day) {",
    "    var current = " + current + ";",
    "    var start = " + start + ";",
    "    return " + ordinal + ";",
    "}",
  ].join("\n");
}
export function applyRepair(site, expressions) {
  const lines = [...site.lines];
  const indent = lines[site.start].match(/^ */)[0];
  lines.splice(
    site.start,
    2,
    indent +
      "var day = calendarOrdinal(date.getFullYear(), date.getMonth(), date.getDate());",
  );
  const point = lines.findIndex((line) => line.includes("function padTill3("));
  assert(
    point > 0 &&
      !lines.some((line) => line.includes("function calendarOrdinal(")),
  );
  lines.splice(
    point,
    0,
    ...helper(expressions)
      .split("\n")
      .map((line) => "    " + line),
    "",
  );
  return lines.join("\n");
}

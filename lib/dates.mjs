import { parse } from "acorn";
import assert from "node:assert/strict";

const getters = new Map([
  ["getDate", "getUTCDate"],
  ["getMonth", "getUTCMonth"],
  ["getFullYear", "getUTCFullYear"],
]);
const fields = new Map([
  ["getDate", "day"],
  ["getMonth", "month"],
  ["getFullYear", "year"],
]);
export function dates(text) {
  const rows = text.trim().split(/\r?\n/);
  assert.ok(rows.length <= 10000);
  return rows.map((row) => {
    assert.ok(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(row),
      "Expected one UTC timestamp per line",
    );
    const canonical = new Date(row).toISOString();
    assert.ok(
      canonical === (row.length === 20 ? row.replace("Z", ".000Z") : row),
      "Invalid calendar date",
    );
    return new Date(row);
  });
}

// Parse a single, explicitly scoped date projection. Never import customer code.
export function projection(source, line) {
  const tree = parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
  });
  const matches = [];
  const stack = [tree];
  const constructors = new Set();
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node.type === "CallExpression" && node.loc.start.line === line)
      matches.push(node);
    if (node.type === "NewExpression") constructors.add(node.callee);
    if (node.type === "Identifier" && node.name === "Date")
      assert.ok(constructors.has(node), "Possible Date shadowing");
    stack.push(...Object.values(node));
  }
  assert.equal(
    matches.length,
    1,
    "Select one direct date getter on its own line",
  );
  const call = matches[0],
    member = call.callee;
  assert.ok(
    member.type === "MemberExpression" &&
      !member.computed &&
      !call.optional &&
      !member.optional,
  );
  const date = member.object;
  assert.ok(
    date.type === "NewExpression" &&
      date.callee.name === "Date" &&
      date.arguments.length === 1 &&
      date.arguments[0].type === "Identifier",
  );
  assert.ok(call.arguments.length === 0 && getters.has(member.property.name));
  const { start, end, name } = member.property;
  return { start, end, name };
}

export function propose(target, ask) {
  const result = JSON.parse(
    ask(
      "No tools. A UTC calendar contract uses new Date(iso)." +
        target.name +
        '(). Return a JSON object only with key "replacement" containing the exact UTC getter name preserving the return type and indexing. If uncertain return {"replacement":"HOLD"}.',
    ),
  );
  assert.equal(
    result.replacement,
    getters.get(target.name),
    "Tirion did not return the allowed substitution",
  );
  return result.replacement;
}

export function measure(times, zones, name, proposed) {
  const field = fields.get(name);
  assert.ok(field && (!proposed || proposed === getters.get(name)));
  return zones.map((zone) => {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      calendar: "gregory",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
    let mismatches = 0,
      failures = 0;
    for (const date of times) {
      const parts = formatter.formatToParts(date);
      const index = field === "month" ? 1 : 0;
      const expected =
        Number(
          date
            .toISOString()
            .slice(...{ day: [8, 10], month: [5, 7], year: [0, 4] }[field]),
        ) - index;
      const local = Number(parts.find((p) => p.type === field).value) - index;
      if (local !== expected) mismatches++;
      if (proposed && date[proposed]() !== expected) failures++;
    }
    return { zone, mismatches, failures: proposed ? failures : null };
  });
}

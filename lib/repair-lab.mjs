import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { projectionSource } from "./repair-contract.mjs";

export const homeRepo = "ranjeetds/NightGuard";
export const target = "examples/ledger.mjs";
export const regression = "ledger-utc.test.mjs";
export function scope(repo, path) {
  assert.match(repo, /^[a-zA-Z0-9][a-zA-Z0-9-]*\/[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
  assert.match(path, /\.mjs$/);
  const parts = path.split("/");
  assert(
    path.length <= 180 &&
      parts.every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part)),
  );
  const example = repo === homeRepo && path === target;
  const key = example ? "ledger" : parts.join("-").slice(0, -4);
  return { repo, path, example, key, test: key + "-utc.test.mjs" };
}
export const defaultScope = scope(homeRepo, target);
const zones = [
  "UTC",
  "America/Los_Angeles",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
  "America/New_York",
  "Europe/Berlin",
];
const probe = fileURLToPath(new URL("./repair-probe.mjs", import.meta.url));

const months = (date) => Number(date.slice(5, 7)) - 1;
const fields = {
  month: months,
  day: (date) => Number(date.slice(8, 10)),
  year: (date) => Number(date.slice(0, 4)),
};
export function regressionCode(spec, parsed) {
  const { field, name } = parsed;
  if (spec.example) assert(name === "periodIndex" && field === "month");
  const label = spec.example ? "ledger" : field + " projection";
  const binding = name === "periodIndex" ? name : name + " as periodIndex";
  const expected = fields[field];
  return `import assert from "node:assert/strict";
import { test } from "node:test";
import { ${binding} } from "./${spec.path}";

test("the ${label} uses UTC on both sides of New Year", () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      assert.equal(periodIndex("2025-01-01T00:00:00Z"), ${expected("2025-01-01")});
      assert.equal(periodIndex("2026-12-31T23:59:59Z"), ${expected("2026-12-31")});
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
`;
}
export function measureProjection(
  source,
  inputs,
  fixed = false,
  spec = defaultScope,
) {
  const parsed = projectionSource(source, fixed);
  const subject = regressionCode(spec, parsed);
  const dir = mkdtempSync("runs/probe-");
  try {
    writeFileSync(join(dir, "candidate.mjs"), source);
    writeFileSync(
      join(dir, "run.test.mjs"),
      subject.replace("./" + spec.path, "./candidate.mjs"),
    );
    const failures = [];
    for (const zone of zones) {
      const values = JSON.parse(
        execFileSync(process.execPath, [probe], {
          cwd: dir,
          env: { TZ: zone },
          input: JSON.stringify(inputs),
          encoding: "utf8",
          timeout: 5000,
        }),
      );
      assert.equal(values.length, inputs.length);
      for (const [i, actual] of values.entries()) {
        const expected = fields[parsed.field](inputs[i]);
        if (expected !== actual) failures.push({ zone, actual, expected });
      }
    }
    if (fixed)
      execFileSync(process.execPath, ["--test", "run.test.mjs"], {
        cwd: dir,
        env: { TZ: "UTC" },
        timeout: 10000,
      });
    return {
      checks: inputs.length * zones.length,
      wrong: failures.length,
      first: failures[0],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

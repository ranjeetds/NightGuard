import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { projectionSource } from "./repair-contract.mjs";

export const target = "examples/ledger.mjs";
export const regression = "ledger-utc.test.mjs";
const zones = [
  "UTC",
  "America/Los_Angeles",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
  "America/New_York",
  "Europe/Berlin",
];
const probe = fileURLToPath(new URL("./repair-probe.mjs", import.meta.url));

export const testCode = `import assert from "node:assert/strict";
import { test } from "node:test";
import { periodIndex } from "./examples/ledger.mjs";

test("the ledger uses UTC on both sides of New Year", () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      assert.equal(periodIndex("2025-01-01T00:00:00Z"), 0);
      assert.equal(periodIndex("2026-12-31T23:59:59Z"), 11);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
`;

export function measureLedger(source, inputs, fixed = false) {
  // Only the validated expression can vary. Never import a model response.
  const original = fixed
    ? source.replace("new Date(iso).getUTCMonth()", "new Date(iso).getMonth()")
    : source;
  const parsed = projectionSource(original);
  assert(parsed.name === "periodIndex" && parsed.field === "month");
  const dir = mkdtempSync("runs/ledger-");
  try {
    mkdirSync(join(dir, "examples"));
    writeFileSync(join(dir, target), source);
    writeFileSync(join(dir, regression), testCode);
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
        const expected = Number(inputs[i].slice(5, 7)) - 1;
        if (expected !== actual) failures.push({ zone, actual, expected });
      }
    }
    if (fixed)
      execFileSync(process.execPath, ["--test", regression], {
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

import assert from "node:assert/strict";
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

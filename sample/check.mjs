import { billingDay } from "./billing.mjs";
import assert from "node:assert/strict";
for (const time of ["00:15", "23:45"]) {
  assert.equal(billingDay("2026-03-01T" + time + ":00Z"), 1, time);
}

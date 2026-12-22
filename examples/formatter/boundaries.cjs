const assert = require("node:assert/strict");
const utc = require("./strftime.js").utc();
for (const [iso, ordinal] of [
  ["2024-01-01T00:00:00Z", "001"],
  ["2024-02-29T00:00:00Z", "060"],
  ["2024-03-10T00:15:00Z", "070"],
  ["2024-03-11T00:15:00Z", "071"],
  ["2024-12-31T23:59:59Z", "366"],
])
  assert.equal(utc("%j", new Date(iso)), ordinal, iso);

import test from "node:test";
import assert from "node:assert/strict";
import { decode, locate } from "./lib/ordinal.mjs";
const edit = {
  current: "new Date(0).setUTCFullYear(year, month, day)",
  start: "new Date(0).setUTCFullYear(year, 0, 1)",
  ordinal: "1 + (current - start) / 86400000",
};
test("the formatter repair accepts only a calendar-day calculation", () => {
  assert.deepEqual(decode(JSON.stringify(edit)), edit);
  for (const change of [
    { start: edit.current },
    { extra: true },
    { ordinal: "current / 86400000" },
    { current: "doSomething()" },
    { ordinal: "(sideEffect(), 1 + (current-start)/86400000)" },
  ]) {
    assert.throws(() => decode(JSON.stringify({ ...edit, ...change })));
  }
  assert.throws(() => locate("unreviewed file", {}));
});

test("formatter replies accept unordered keys and reject missing fields", () => {
  const { ordinal, start, current } = edit;
  assert.deepEqual(decode(JSON.stringify({ ordinal, start, current })), edit);
  for (const partial of [{ ordinal, start }, { current, start }, { current, ordinal }]) {
    assert.throws(() => decode(JSON.stringify(partial)));
  }
});

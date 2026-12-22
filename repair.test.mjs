import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import {
  projectionSource,
  requestFix,
  usesUTC,
} from "./lib/repair-contract.mjs";
import {
  publish,
  verifyPR,
  pending,
  protection,
} from "./lib/repair-github.mjs";
import {
  measureProjection,
  target,
  regression,
  scope,
  regressionCode,
} from "./lib/repair-lab.mjs";
import { dates } from "./lib/dates.mjs";
import { required } from "./lib/checks.mjs";

const ledger =
  "// Calendar periods\nexport function periodIndex(iso) { return new Date(iso).getMonth(); }\n";
const result = { expression: "new Date(iso).getUTCMonth()" };
const observation = { expected: 0, actual: 11, zone: "America/Los_Angeles" };
const base = "a".repeat(40);
const head = "b".repeat(40);
const ticket = {
  head,
  number: 3,
  url: "https://github.com/ranjeetds/NightGuard/pull/3",
};
const pr = {
  number: 3,
  html_url: ticket.url,
  state: "open",
  head: { sha: head, repo: { full_name: "ranjeetds/NightGuard" } },
  base: { ref: "main", sha: base },
};
const rule = {
  type: "required_status_checks",
  ruleset_id: 1,
  parameters: {
    strict_required_status_checks_policy: true,
    required_status_checks: required.map(([integration_id, context]) => ({
      integration_id,
      context,
    })),
  },
};
const checks = required.map(([id, name]) => ({
  name,
  app: { id },
  head_sha: head,
  conclusion: "success",
  status: "completed",
}));

test("Tirion receives a failing observation, no module or input list; only a UTC expression is accepted", () => {
  const edit = requestFix(ledger, observation, (prompt) => {
    assert.match(prompt, /getMonth/);
    assert.match(prompt, /Los_Angeles/);
    assert.doesNotMatch(prompt, /periodIndex|Calendar periods/);
    return JSON.stringify(result);
  });
  assert.equal(edit.source, ledger.replace("getMonth", "getUTCMonth"));
  for (const answer of [
    "HOLD",
    "{}",
    '{"expression":"getUTCMonth(); run()"}',
    JSON.stringify({ ...result, other: 1 }),
  ])
    assert.throws(() => requestFix(ledger, observation, () => answer));
  for (const bad of [
    ledger + "run()",
    ledger.replace("iso) {", "iso=run()) {"),
    ledger.replace("periodIndex", "Date"),
    ledger.replace("getMonth", "getHours"),
  ])
    assert.throws(() => projectionSource(bad));
});
test("the real module changes month in 11 of 36 host cases and the repair passes the regression test", () => {
  mkdirSync("runs", { recursive: true });
  const inputs = dates(readFileSync("examples/periods.txt", "utf8")).map((d) =>
    d.toISOString(),
  );
  assert.deepEqual(measureProjection(ledger, inputs), {
    checks: 36,
    wrong: 11,
    first: observation,
  });
  const fixed = requestFix(ledger, observation, () => JSON.stringify(result));
  assert.equal(measureProjection(fixed.source, inputs, true).wrong, 0);
  assert.throws(() => measureProjection(fixed.source + "run()", inputs, true));
});

test("retries reuse only the same branch, parent, tree and PR", () => {
  const proof = {
    base,
    original: { wrong: 11 },
    corrected: { checks: 36, wrong: 0 },
  };
  const source = ledger.replace("getMonth", "getUTCMonth");
  const existing = "refs/heads/codex/utc-ledger-" + base.slice(0, 12);
  let published = false,
    treeId = "new";
  const api = (path, payload) => {
    if (path === "git/ref/heads/main") return { object: { sha: base } };
    if (path === "git/commits/" + base) return { tree: { sha: "old" } };
    if (path === "git/trees") {
      assert.deepEqual(
        payload.tree.map((t) => t.path),
        [target, regression],
      );
      assert.equal(payload.tree[0].content, source);
      return { sha: "new" };
    }
    if (path.startsWith("git/matching-refs/"))
      return published ? [{ ref: existing, object: { sha: head } }] : [];
    if (path === "git/commits" && !published) return { sha: head };
    if (path === "git/refs" && !published) return {};
    if (path === "git/commits/" + head)
      return { tree: { sha: treeId }, parents: [{ sha: base }] };
    if (path.startsWith("pulls?")) return published ? [pr] : [];
    if (path === "pulls" && !published) {
      assert.equal(payload.draft, true);
      published = true;
      return pr;
    }
    assert.fail("Unexpected request");
  };
  assert.deepEqual(publish(api, proof, source), ticket);
  assert.deepEqual(publish(api, proof, source), ticket);
  treeId = "other";
  assert.throws(() => publish(api, proof, source), /content changed/);
});

test("untrusted apps and unfinished checks cannot clear a failed or missing gate", () => {
  assert.equal(pending(head, checks), false);
  assert.equal(pending(head, []), true);
  assert.equal(pending(base, checks), true);
  assert.equal(
    pending(head, [{ ...checks[0], app: { id: 1 } }, checks[1]]),
    true,
  );
  assert.equal(
    pending(head, [...checks, { ...checks[1], status: "queued" }]),
    true,
  );
  for (const conclusion of ["skipped", "neutral", "cancelled", "failure"])
    assert.throws(() =>
      pending(head, [...checks, { ...checks[0], conclusion }]),
    );
  assert.throws(() => protection(() => []));
  assert.throws(() =>
    protection((path) =>
      path === "rulesets/1"
        ? { enforcement: "active", bypass_actors: [{}] }
        : [rule],
    ),
  );
});
test("a changed PR or missing enforcement invalidates a green check snapshot", async () => {
  const responses = {
    "pulls/3": pr,
    ["commits/" + head + "/check-runs?filter=latest&per_page=100"]: {
      check_runs: checks,
      total_count: 2,
    },
    "rules/branches/main": [rule],
    "rulesets/1": { enforcement: "active", bypass_actors: [] },
    "git/ref/heads/main": { object: { sha: base } },
  };
  const run = () =>
    verifyPR(
      (path) => responses[path],
      base,
      ticket,
      () => {},
      1,
    );
  assert.equal((await run()).length, 2);
  for (const [key, bad] of [
    ["pulls/3", { ...pr, state: "closed" }],
    ["pulls/3", { ...pr, head: { sha: base } }],
    ["git/ref/heads/main", { object: { sha: head } }],
    ["rules/branches/main", []],
  ]) {
    const saved = responses[key];
    responses[key] = bad;
    await assert.rejects(run);
    responses[key] = saved;
  }
});

test("recorded review and checkpoint replay refer to the same gated repair", () => {
  const read = (name) =>
    JSON.parse(readFileSync("examples/repair/" + name + ".json", "utf8"));
  const original = read("review"),
    restored = read("resume");
  assert.deepEqual(restored.pr, original.pr);
  assert.deepEqual(restored.edit, original.edit);
  assert.equal(
    original.steps.filter(
      (e) => e.step === "tirionRepair" && e.status === "passed",
    ).length,
    1,
  );
  assert(!restored.steps.some((e) => e.step === "tirionRepair"));
  assert(
    restored.steps.some(
      (e) => e.step === "restoreEdit" && e.status === "passed",
    ),
  );
  for (const run of [original, restored]) {
    assert.equal(run.verdict, "REVIEW");
    assert.equal(run.corrected.wrong, 0);
    assert.equal(run.original.wrong, 11);
    assert.equal(run.corrected.checks, 36);
    assert.deepEqual(
      run.checks.map((c) => c.name),
      required.map(([, name]) => name),
    );
    assert.deepEqual(
      run.steps.slice(-2).map((e) => e.status),
      ["passed", "REVIEW"],
    );
  }
});

test("explicit targets support day and year exports without a custom adapter", () => {
  mkdirSync("runs", { recursive: true });
  const inputs = dates(readFileSync("examples/periods.txt", "utf8")).map((t) =>
    t.toISOString(),
  );
  for (const suffix of ["Date", "FullYear"]) {
    const spec = scope("org/project", "src/calendar.mjs");
    const source =
      "export function project(iso) { return new Date(iso).get" +
      suffix +
      "(); }";
    const measurement = measureProjection(source, inputs, false, spec);
    assert(measurement.wrong > 0);
    const fixed = requestFix(source, measurement.first, () =>
      JSON.stringify({ expression: "new Date(iso).getUTC" + suffix + "()" }),
    );
    const code = regressionCode(spec, projectionSource(fixed.source, true));
    assert(
      code.includes(
        'import { project as periodIndex } from "./src/calendar.mjs"',
      ),
    );
    assert.equal(measureProjection(fixed.source, inputs, true, spec).wrong, 0);
  }
});
test("module selection excludes paths outside the repo and unsupported file types", () => {
  for (const path of [
    "../run.mjs",
    "src/../../a.mjs",
    "/tmp/a.mjs",
    "foo.js",
    ".github/run.mjs",
    "a\n.mjs",
    'bad".mjs',
  ])
    assert.throws(() => scope("org/project", path));
  assert.throws(() => scope("org/../project", "test.mjs"));
});

test("already-correct input is verified without proposing a second repair", () => {
  const fixed = ledger.replace("getMonth", "getUTCMonth");
  assert.equal(usesUTC(ledger), false);
  assert.equal(usesUTC(fixed), true);
  assert.throws(() => usesUTC(fixed + "run()"));
  assert.throws(() =>
    requestFix(fixed, observation, () => assert.fail("Unexpected Tirion call")),
  );
  assert.throws(() => usesUTC(fixed.replace("getUTCMonth", "getUTCHours")));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  headline,
  message,
  propose,
  recover,
  rule,
  status,
} from "./lib/gate-recovery.mjs";
import { mutation } from "./lib/gate-services.mjs";
import { defaultScope, homeRepo } from "./lib/repair-lab.mjs";
import { required } from "./lib/checks.mjs";
const base = "a".repeat(40),
  head = "b".repeat(40),
  corrected = "c".repeat(40);
const path = "lib/ordinal.mjs",
  branch = "codex/utc-example";
const source =
  'assert.deepEqual(Object.keys(reply).sort(), ["current", "ordinal", "start"]);';
const answer = '{"comparator":"(a, b) => a.localeCompare(b)"}';
const annotation = {
  annotation_level: "failure",
  title: message,
  path,
  start_line: 1,
  end_line: 1,
  message:
    "See more on https://sonarcloud.io/project/issues?id=ranjeetds_NightGuard&issues=Q&pullRequest=8",
};
function checks(sha, bad) {
  return required.map(([id, name]) => ({
    id: 80,
    app: { id },
    name,
    head_sha: sha,
    status: "completed",
    conclusion: id === 12526 && bad ? "failure" : "success",
    output: { annotations_count: 1 },
  }));
}
function scenario() {
  const repo = { full_name: homeRepo };
  const env = {
    asks: 0,
    writes: 0,
    sha: head,
    verdict: "HOLD",
    note: { ...annotation },
    issue: {
      key: "Q",
      rule,
      component: homeRepo.replace("/", "_") + ":" + path,
      message,
      pullRequest: "8",
      line: 1,
      status: "OPEN",
    },
  };
  const pr = {
    number: 8,
    base: { ref: "main", sha: base, repo },
    head: { ref: branch, repo, sha: head },
    user: { login: "ranjeetds" },
    state: "open",
    draft: true,
  };
  env.pr = pr;
  function api(key) {
    if (key === "pulls/8") return pr;
    if (key === "git/ref/heads/main") return { object: { sha: base } };
    if (key === "rules/branches/main")
      return [
        {
          type: "required_status_checks",
          ruleset_id: 1,
          parameters: {
            strict_required_status_checks_policy: true,
            required_status_checks: required.map(
              ([integration_id, context]) => ({ integration_id, context }),
            ),
          },
        },
      ];
    if (key === "rulesets/1")
      return { enforcement: "active", bypass_actors: [] };
    if (key === "git/commits/" + head)
      return { message: env.last ?? "candidate" };
    if (key === "check-runs/80/annotations") return [env.note];
    if (key.startsWith("commits/")) {
      const sha = key.split("/")[1];
      const rows = checks(
        sha,
        sha === head ? !env.green : sha === corrected && env.stillBad,
      );
      if (env.testsFail && sha === head) rows[1].conclusion = "failure";
      return { total_count: 2, check_runs: rows };
    }
    assert.fail("Unexpected request " + key);
  }
  api.spec = defaultScope;
  const services = {
    ask() {
      env.asks++;
      if (env.race) pr.head.sha = base;
      return env.answer ?? answer;
    },
    read(sha) {
      return sha === head ? source : env.edited;
    },
    issue() {
      return env.issue;
    },
    reserve() {
      assert(!env.reserved);
      env.reserved = true;
    },
    commit(ref, expected, target, text) {
      assert.equal(ref, branch);
      assert.equal(expected, head);
      assert.equal(target, path);
      env.writes++;
      env.edited = text;
      pr.head.sha = corrected;
      return corrected;
    },
  };
  const proof = { pr: { head, number: 8 } };
  env.proof = proof;
  env.run = () =>
    recover({
      api,
      base,
      ticket: proof.pr,
      proof,
      services,
      record: () => {},
      attempts: 1,
    });
  return env;
}
test("one constrained edit and two checks on the corrected revision", async () => {
  const e = scenario();
  const rows = await e.run();
  assert.equal(e.proof.gate.initial, "HOLD");
  assert.equal(e.proof.gate.verdict, "REVIEW");
  assert.equal(e.proof.pr.head, corrected);
  assert.equal(rows.length, 2);
  assert.equal(e.asks, 1);
  assert.equal(e.writes, 1);
  assert.equal(
    e.edited,
    source.replace(".sort()", ".sort((a, b) => a.localeCompare(b))"),
  );
  const { input } = mutation(branch, head, path, e.edited).variables;
  assert.equal(input.expectedHeadOid, head);
  assert.equal(input.fileChanges.additions.length, 1);
});
test("green PR never calls Tirion or writes", async () => {
  const e = scenario();
  e.green = true;
  await e.run();
  assert.equal(e.asks + e.writes, 0);
});
test("missing, foreign, stale and pending checks cannot authorize a repair", () => {
  const rows = checks(head, true);
  for (const changes of [
    { head_sha: base },
    { app: { id: 1 } },
    { status: "queued" },
  ]) {
    assert.equal(
      status(head, [{ ...rows[0], ...changes }, rows[1]]).state,
      "WAIT",
    );
  }
  assert.equal(status(head, []).state, "WAIT");
});
test("a second failure cannot start another repair", async () => {
  const e = scenario();
  e.stillBad = true;
  await assert.rejects(e.run);
  assert.equal(e.writes, 1);
  assert.equal(e.asks, 1);
  assert.equal(e.proof.gate.verdict, "HOLD");
});
test("a changed SHA, fork, closed PR, unsupported issue, invalid edit or failed CI stops all writes", async () => {
  for (const change of [
    (e) => (e.race = true),
    (e) => (e.testsFail = true),
    (e) => (e.issue.rule = "different"),
    (e) => (e.pr.head.repo = { full_name: "someone/fork" }),
    (e) => (e.pr.head.ref = "main"),
    (e) => (e.pr.draft = false),
    (e) => (e.pr.state = "closed"),
    (e) => (e.note.path = "other.mjs"),
    (e) => (e.issue.key = "old"),
    (e) => (e.last = headline),
    (e) => (e.answer = '{"comparator":"different"}'),
  ]) {
    const e = scenario();
    change(e);
    await assert.rejects(e.run);
    assert.equal(e.writes, 0);
    assert.equal(e.proof.gate.verdict, "HOLD");
  }
});
test("edits are confined to one lowercase key assertion", () => {
  for (const text of [
    source.replace("current", "Current"),
    source.replace("reply", "getReply()"),
    source + source,
    source.replace("deepEqual", "ok"),
    source.replace("current", "z"),
  ]) {
    assert.throws(() => propose(text, 1, () => answer));
  }
});

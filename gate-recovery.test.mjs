import gate from "./docs/gate.json" with { type: "json" };
import snapshot from "./examples/formatter/acknowledgement.json" with { type: "json" };

import { journal, digest } from "./lib/gate-intent.mjs";
import {
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    result: {
      sha: corrected,
      author: { login: "ranjeetds" },
      parents: [{ sha: head }],
      commit: { message: headline, verification: { verified: true } },
      files: [
        { filename: path, status: "modified", additions: 1, deletions: 1 },
      ],
    },
    trace: [],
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
    if (key === "commits/" + corrected) return env.result;
    if (key === "pulls/8") {
      if (env.writes && env.offline) throw Error("No connection");
      return pr;
    }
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
    journal: {
      load: () => env.pending,
      save: (_, intent) => {
        assert.equal(env.pending, undefined);
        env.pending = structuredClone(intent);
      },
    },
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
      assert.ok(services.journal.load({ number: 8, head }));
      env.writes++;
      if (env.noCommit) throw Error("Request never arrived");
      env.edited = text;
      pr.head.sha = corrected;
      env.afterWrite?.(env);
      if (env.lost) throw Error("Lost reply after commit");
      return corrected;
    },
  };
  const proof = { pr: { head, number: 8 } };
  env.proof = proof;
  env.services = services;
  env.api = api;
  env.run = () =>
    recover({
      api,
      base,
      ticket: proof.pr,
      proof,
      services,
      record: (step, status) => env.trace.push([step, status]),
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

test("lost GitHub response verifies the single accepted commit and both checks", async () => {
  const e = scenario();
  e.lost = true;
  assert.equal((await e.run()).length, 2);
  assert.equal(e.proof.gate.verdict, "REVIEW");
  assert.equal(e.proof.gate.recovery, "missing-reply");
  assert.equal(e.proof.pr.head, corrected);
  assert.deepEqual(
    e.trace.filter(([s]) => s === "reconcile"),
    [
      ["reconcile", "reading"],
      ["reconcile", "matched"],
    ],
  );
  assert.deepEqual([e.asks, e.writes], [1, 1]);
});

test("a fresh watcher with the original ticket can recover read-only from disk", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ng-journal-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const first = scenario();
  first.services.journal = journal(folder);
  first.lost = true;
  first.offline = true;
  await assert.rejects(first.run);
  assert.equal(first.proof.gate.verdict, "HOLD");
  assert.deepEqual([first.asks, first.writes], [1, 1]);
  const second = scenario();
  second.services.journal = journal(folder);
  second.pr.head.sha = corrected;
  second.edited = first.edited;
  const checks = await second.run();
  assert.equal(checks.length, 2);
  assert.equal(second.proof.gate.recovery, "resume");
  assert.equal(second.proof.gate.verdict, "REVIEW");
  assert.equal(second.proof.pr.head, corrected);
  assert.deepEqual([second.asks, second.writes], [0, 0]);
});

test("unconfirmed write stays on HOLD across retries without resending", async () => {
  const e = scenario();
  e.noCommit = true;
  await assert.rejects(e.run);
  await assert.rejects(e.run);
  assert.equal(e.proof.gate.verdict, "HOLD");
  assert.deepEqual([e.asks, e.writes], [1, 1]);
});

test("unrelated or unverifiable commits cannot resolve a missing reply", async () => {
  for (const change of [
    (e) => e.result.parents.push({ sha: base }),
    (e) => (e.result.parents[0].sha = base),
    (e) => (e.result.author.login = "someone"),
    (e) => (e.result.commit.verification.verified = false),
    (e) => (e.result.commit.message = "Other change"),
    (e) => e.result.files.push({ ...e.result.files[0] }),
    (e) => (e.result.files[0].filename = "lib/other.mjs"),
    (e) => (e.result.files[0].additions = 2),
    (e) => (e.edited += " "),
    (e) => (e.pr.head.ref = "codex/utc-other"),
    (e) => (e.pr.draft = false),
    (e) => (e.stillBad = true),
  ]) {
    const e = scenario();
    e.lost = true;
    e.afterWrite = change;
    await assert.rejects(e.run);
    assert.equal(e.proof.gate.verdict, "HOLD");
    assert.deepEqual([e.asks, e.writes], [1, 1]);
  }
});

test("a stale or changed intent cannot authorize another attempt", async () => {
  for (const field of [
    "base",
    "number",
    "parent",
    "contentHash",
    "repo",
    "branch",
  ]) {
    const e = scenario();
    e.lost = true;
    e.offline = true;
    await assert.rejects(e.run);
    e.offline = false;
    e.pending[field] = base + "stale";
    await assert.rejects(e.run);
    assert.equal(e.proof.gate.verdict, "HOLD");
    assert.deepEqual([e.asks, e.writes], [1, 1]);
  }
});

test("journal never replaces a reservation or follows a link", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ng-intent-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const j = journal(dir);
  const ticket = { head, number: 8 };
  j.save(ticket, { version: 1 });
  assert.throws(() => j.save(ticket, { version: 1 }));
  const path = join(dir, readdirSync(dir)[0]);
  writeFileSync(path, '{"version":');
  assert.throws(() => j.load(ticket));
  rmSync(path);
  symlinkSync("absent", path);
  assert.throws(() => j.load(ticket));
});

test("PR 8 recorded evidence with a simulated lost GitHub response", async (t) => {
  const e = scenario();
  const { base: revision, gate: g } = gate.trial;
  const ticket = { head: g.original, number: 8 };
  const full = snapshot.correctedLines.join("\n");
  const previous = full.replace(".sort(" + g.comparator + ")", ".sort()");
  assert.equal(digest(previous), snapshot.original);
  assert.equal(digest(full), snapshot.corrected);
  e.pr.base.sha = revision;
  e.pr.head.sha = g.original;
  e.pr.head.ref = "codex/utc-validator-recovery";
  const checks = (runs) => {
    const check_runs = runs.map((c) => ({
      ...c,
      app: { id: c.app_id },
      output: { annotations_count: c.id === g.finding.check ? 1 : 0 },
    }));
    return { total_count: runs.length, check_runs };
  };
  const api = Object.assign(
    (key) => {
      if (key === "git/ref/heads/main") return { object: { sha: revision } };
      if (key === "git/commits/" + g.original)
        return { message: "Controlled regression" };
      if (key === "commits/" + g.corrected) return snapshot.commit;
      if (key === "check-runs/" + g.finding.check + "/annotations")
        return [snapshot.annotation];
      if (key.startsWith("commits/" + g.original + "/check-runs?"))
        return checks(gate.checksBefore);
      if (key.startsWith("commits/" + g.corrected + "/check-runs?"))
        return checks(gate.checksAfter);
      if (key.startsWith("commits/" + revision + "/check-runs?"))
        return checks(snapshot.baseChecks);
      return e.api(key);
    },
    { spec: defaultScope },
  );
  const folder = mkdtempSync(join(tmpdir(), "ng-pr8-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  e.answer = JSON.stringify({ comparator: g.comparator });
  const services = {
    ...e.services,
    journal: journal(folder),
    issue: () => gate.issue,
    read: (sha, name) => {
      assert.equal(name, g.finding.path);
      assert([g.original, g.corrected].includes(sha));
      return sha === g.original ? previous : full;
    },
    commit(ref, parent, name, content) {
      assert.equal(ref, e.pr.head.ref);
      assert.equal(parent, g.original);
      assert.equal(name, g.finding.path);
      assert.equal(content, full);
      e.writes++;
      e.pr.head.sha = snapshot.commit.sha;
      throw Error("Simulated loss of reply");
    },
  };
  const proof = {};
  const accepted = await recover({
    api,
    base: revision,
    ticket,
    proof,
    services,
    attempts: 1,
    record: (...row) => e.trace.push(row),
  });
  assert.equal(proof.gate.recovery, "missing-reply");
  assert.equal(proof.gate.verdict, "REVIEW");
  assert.equal(proof.pr.head, g.corrected);
  assert.deepEqual(accepted, g.checks);
  assert.deepEqual([e.asks, e.writes], [1, 1]);
});

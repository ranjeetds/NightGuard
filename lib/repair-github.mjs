import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { installed } from "./paths.mjs";
import { requireChecks, required } from "./checks.mjs";
import { defaultScope, regressionCode } from "./repair-lab.mjs";

import { projectionSource } from "./repair-contract.mjs";
export function forRepo(spec) {
  const repo = spec.repo;
  function github(path, body) {
    const args = ["api", "repos/" + repo + "/" + path];
    if (body) args.push("--method", "POST", "--input", "-");
    return JSON.parse(
      execFileSync(installed("gh"), args, {
        input: body && JSON.stringify(body),
        encoding: "utf8",
        timeout: 30000,
        stdio: ["pipe", "pipe", "pipe"],
        maxBuffer: 3000000,
      }),
    );
  }

  return Object.assign(github, { spec });
}
export function protection(api) {
  const rule = api("rules/branches/main").find(
    ({ type, parameters: p }) =>
      type === "required_status_checks" &&
      p.strict_required_status_checks_policy &&
      required.every(([id, context]) =>
        p.required_status_checks.some(
          (c) => c.integration_id === id && c.context === context,
        ),
      ),
  );
  assert.ok(rule, "Required main checks missing");
  const policy = api("rulesets/" + rule.ruleset_id);
  assert.ok(
    policy.enforcement === "active" && policy.bypass_actors?.length === 0,
    "Unenforced ruleset",
  );
  return {
    id: rule.ruleset_id,
    strict: true,
    checks: required.map(([, name]) => name),
  };
}

export function results(api, sha) {
  const response = api(
    "commits/" + sha + "/check-runs?filter=latest&per_page=100",
  );
  assert.equal(
    response.total_count,
    response.check_runs.length,
    "Incomplete list of checks",
  );
  return response.check_runs;
}

export function baseline(api, base) {
  assert.match(base, /^[a-f0-9]{40}$/);
  assert.equal(api("git/ref/heads/main").object.sha, base, "Stale main");
  requireChecks(base, results(api, base));
  return protection(api);
}

export function publish(api, proof, source) {
  const { base, original, corrected } = proof;
  const spec = api.spec ?? defaultScope;
  const { path: target, test: regression, key } = spec;
  const parsed = projectionSource(source, true);
  const testCode = regressionCode(spec, parsed);
  const title = "Use the UTC " + parsed.field + " in " + target;
  const files = [
    [target, source],
    [regression, testCode],
  ];
  const body = [
    "NightGuard reproduced a " +
      parsed.field +
      " boundary error in `" +
      target +
      "`.",
    "Omega sent the failing calendar projection to Tirion. The runner accepted only the matching UTC getter and tested the changed module in six host time zones.",
    "**" +
      original.wrong +
      " → " +
      corrected.wrong +
      " mismatches across " +
      corrected.checks +
      " comparisons.** The regression test also checks both sides of New Year. Run `node --test " +
      regression +
      "` to reproduce it.",
    "Please confirm that the application contract uses UTC. Merge remains a human decision.",
  ].join("\n\n");
  return publishChange(api, base, { key, title, files, body });
}

export function publishChange(api, base, { key, title, files, body }) {
  const { repo } = api.spec ?? defaultScope;
  const tree = files.map(([path, content]) => ({
    path,
    content,
    mode: "100644",
    type: "blob",
  }));
  const owner = repo.split("/")[0];
  assert.equal(api("git/ref/heads/main").object.sha, base, "Main changed");
  const parent = api("git/commits/" + base);
  const treeId = api("git/trees", { base_tree: parent.tree.sha, tree }).sha;
  const branch = "codex/utc-" + key + "-" + base.slice(0, 12);
  const ref = "refs/heads/" + branch;
  // A retry can reuse this branch only if the exact tree and parent match.
  const existing = api("git/matching-refs/heads/" + branch).find(
    (r) => r.ref === ref,
  );
  let head = existing?.object.sha;
  if (!head) {
    head = api("git/commits", {
      message: title,
      tree: treeId,
      parents: [base],
    }).sha;
    api("git/refs", { ref, sha: head });
  }
  const remote = api("git/commits/" + head);
  assert.equal(remote.tree.sha, treeId, "Branch content changed");
  assert.deepEqual(
    remote.parents.map((p) => p.sha),
    [base],
  );
  const open = api(
    "pulls?state=all&head=" + owner + ":" + branch + "&base=main",
  );
  assert(open.length <= 1);
  const pr =
    open[0] ??
    api("pulls", {
      head: branch,
      base: "main",
      draft: true,
      title,
      body,
    });
  const ticket = { head, number: pr.number, url: pr.html_url };
  validatePR(pr, base, ticket, repo);
  return ticket;
}

export function validatePR(pr, base, ticket, repo) {
  assert.equal(pr.state, "open");
  assert.equal(pr.base.ref, "main");
  assert.equal(pr.base.sha, base, "Stale PR base");
  assert.equal(pr.head.sha, ticket.head, "PR head changed");
  assert.equal(pr.head.repo.full_name, repo);
}

export function pending(sha, checks) {
  let wait = false;
  for (const [id, name] of required) {
    const matches = checks.filter(
      (c) => c.head_sha === sha && c.app?.id === id && c.name === name,
    );
    if (!matches.length) wait = true;
    for (const c of matches) {
      if (c.status === "completed")
        assert.equal(c.conclusion, "success", "Failed check: " + name);
      else wait = true;
    }
  }
  return wait;
}

export async function verifyPR(api, base, ticket, record, attempts = 60) {
  const readPR = () =>
    validatePR(
      api("pulls/" + ticket.number),
      base,
      ticket,
      (api.spec ?? defaultScope).repo,
    );
  for (let i = 0; i < attempts; i++) {
    readPR();
    const runs = results(api, ticket.head);
    if (!pending(ticket.head, runs)) {
      const checks = requireChecks(ticket.head, runs);
      protection(api);
      assert.equal(api("git/ref/heads/main").object.sha, base, "Main changed");
      readPR();
      return checks;
    }
    if (i === 0) record("checks", "waiting");
    if (i + 1 < attempts) await delay(8000);
  }
  throw Error("Required checks did not finish");
}

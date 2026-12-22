import assert from "node:assert/strict";
import { parse } from "acorn";
import { setTimeout as delay } from "node:timers/promises";
import { required, requireChecks } from "./checks.mjs";
import { baseline, results, validatePR, verifyPR } from "./repair-github.mjs";
import { homeRepo } from "./repair-lab.mjs";
import {
  digest,
  observedHead,
  sendOnce,
  verifyCommit,
} from "./gate-intent.mjs";
import { pipeline } from "./workflow.mjs";

export const rule = "javascript:S2871";
export const message =
  'Provide a compare function that depends on "String.localeCompare", to reliably sort elements alphabetically.';
export const headline = "NightGuard: make validator key ordering explicit";
const parseCode = (text) =>
  parse(text, { ecmaVersion: 2022, sourceType: "module", locations: true });
export function status(sha, checks) {
  let failure;
  let waiting = false;
  for (const [app, name] of required) {
    const rows = checks.filter(
      (c) => c.app?.id === app && c.name === name && c.head_sha === sha,
    );
    if (!rows.length) waiting = true;
    for (const c of rows) {
      if (c.status !== "completed") waiting = true;
      else if (c.conclusion !== "success") {
        assert(
          app === 12526 && c.conclusion === "failure" && rows.length === 1,
          "Failed tests or ambiguous gate",
        );
        failure = c;
      }
    }
  }
  if (waiting) return { state: "WAIT" };
  if (failure) return { state: "HOLD", failure };
  return { state: "REVIEW", checks: requireChecks(sha, checks) };
}

export function finding(run, annotations, issue, number) {
  assert(
    run.output.annotations_count === 1 && annotations.length === 1,
    "Only one finding is eligible",
  );
  const [a] = annotations;
  assert.equal(a.annotation_level, "failure");
  assert.match(a.path, /^lib\/[a-z][a-z0-9-]*\.mjs$/);
  assert(a.start_line === a.end_line && a.start_line > 0);
  assert.equal(a.title, message);
  const link = new URL(a.message.trim().replace("See more on ", ""));
  assert.equal(link.origin, "https://sonarcloud.io");
  assert.equal(link.searchParams.get("id"), "ranjeetds_NightGuard");
  assert.equal(link.searchParams.get("pullRequest"), String(number));
  assert.equal(link.searchParams.get("issues"), issue.key);
  assert.equal(issue.rule, rule);
  assert.equal(issue.component, "ranjeetds_NightGuard:" + a.path);
  assert.equal(issue.message, message);
  assert.equal(String(issue.pullRequest), String(number));
  assert.equal(issue.line, a.start_line);
  assert.equal(issue.status, "OPEN");
  return { rule, path: a.path, line: a.start_line, check: run.id };
}

// Change only the empty arguments of a key sort inside a simple literal-key assertion.
function sortSite(source, line) {
  const candidates = [];
  const ast = parseCode(source);
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (
      node.type === "CallExpression" &&
      source.slice(node.callee.start, node.callee.end) === "assert.deepEqual"
    ) {
      const [call, keys] = node.arguments;
      if (call?.loc.start.line === line && keys?.type === "ArrayExpression")
        candidates.push({ call, keys });
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(ast);
  assert.equal(candidates.length, 1, "Ambiguous assertion");
  const { call, keys } = candidates[0];
  const expression = source.slice(call.start, call.end);
  assert.match(expression, /^Object\.keys\([A-Za-z_$][\w$]*\)\.sort\(\)$/);
  const names = keys.elements.map((n) => n.value);
  assert(
    names.length > 1 &&
      names.every(
        (s, i) =>
          typeof s === "string" &&
          /^[a-z]+$/.test(s) &&
          (!i || names[i - 1] < s),
      ),
    "Only lowercase sorted ASCII keys",
  );
  return { expression, names, offset: call.end - 1 };
}
export function propose(source, line, ask) {
  const site = sortSite(source, line);
  const { expression } = site;
  const reply = JSON.parse(
    ask(
      "No tools. Fix SonarQube " +
        rule +
        " for " +
        expression +
        ". Keys are lowercase ASCII. Return JSON only with a single field comparator. Use an ascending arrow comparator with parameters a and b and localeCompare.",
    ),
  );
  assert.deepEqual(Object.keys(reply), ["comparator"]);
  assert.equal(
    reply.comparator.replaceAll(" ", ""),
    "(a,b)=>a.localeCompare(b)",
    "Unexpected comparator",
  );
  return applyComparator(source, site);
}
function applyComparator(source, { names, offset }) {
  const comparator = "(a, b) => a.localeCompare(b)";
  const content = source.slice(0, offset) + comparator + source.slice(offset);
  parseCode(content);
  assert.deepEqual(
    [...names].reverse().sort((a, b) => a.localeCompare(b)),
    names,
  );
  return { content, comparator };
}
export function inspect(api, base, ticket) {
  const pr = api("pulls/" + ticket.number);
  validatePR(pr, base, ticket, homeRepo);
  assert.equal(pr.base.repo.full_name, homeRepo);
  assert.equal(pr.draft, true, "Only draft PRs may be changed");
  assert.equal(pr.user.login, "ranjeetds");
  assert.match(pr.head.ref, /^codex\/utc-[a-z0-9-]+$/);
  assert.equal(api("git/ref/heads/main").object.sha, base);
  return pr.head.ref;
}
async function waitForGate(api, base, ticket, attempts) {
  for (let i = 0; i < attempts; i++) {
    inspect(api, base, ticket);
    const result = status(ticket.head, results(api, ticket.head));
    if (result.state !== "WAIT") return result;
    if (i + 1 < attempts) await delay(8000);
  }
  throw Error("Checks incomplete");
}
function intentFor(base, ticket, branch, finding, edit) {
  return {
    version: 1,
    repo: homeRepo,
    base,
    number: ticket.number,
    parent: ticket.head,
    branch,
    finding,
    contentHash: digest(edit.content),
  };
}
function restoreEdit(services, base, ticket, intent) {
  const { path, line, check, rule: issueRule } = intent.finding;
  assert.match(path, /^lib\/[a-z][a-z0-9-]*\.mjs$/);
  assert.match(intent.branch, /^codex\/utc-[a-z0-9-]+$/);
  assert.equal(issueRule, rule);
  assert(
    Number.isSafeInteger(line) &&
      line > 0 &&
      Number.isSafeInteger(check) &&
      check > 0,
  );
  const source = services.read(ticket.head, path);
  const edit = applyComparator(source, sortSite(source, line));
  assert.deepEqual(
    intent,
    intentFor(base, ticket, intent.branch, { rule, path, line, check }, edit),
  );
  return edit;
}

export async function recover({
  api,
  base,
  ticket,
  record,
  proof,
  services,
  attempts = 60,
}) {
  assert.equal(api.spec.repo, homeRepo);
  assert.match(ticket.head, /^[a-f0-9]{40}$/);
  assert(Number.isSafeInteger(ticket.number) && ticket.number > 0);
  let branch, failure, issue, original, edit, next;
  const log = (proof.gate = { original: ticket.head, verdict: "HOLD" });
  const pending = services.journal.load(ticket);
  const jobs = {
    async inspectGate() {
      if (pending) {
        baseline(api, base);
        branch = pending.branch;
        edit = restoreEdit(services, base, ticket, pending);
        log.finding = pending.finding;
        log.comparator = edit.comparator;
        log.recovery = "resume";
        return { readOnly: true };
      }
      branch = inspect(api, base, ticket);
      baseline(api, base);
      const observed = await waitForGate(api, base, ticket, attempts);
      failure = observed.failure;
      log.initial = observed.state;
      return { initial: log.initial };
    },
    async diagnose() {
      if (!failure) return { skipped: true };
      assert(
        !api("git/commits/" + ticket.head).message.startsWith(headline),
        "Automatic correction already attempted",
      );
      issue = await services.issue(ticket.number);
      const notes = api("check-runs/" + failure.id + "/annotations");
      log.finding = finding(failure, notes, issue, ticket.number);
      original = services.read(ticket.head, log.finding.path);
      return log.finding;
    },
    tirionCorrection() {
      if (!failure) return { skipped: true };
      services.reserve(ticket);
      edit = propose(original, issue.line, services.ask);
      log.comparator = edit.comparator;
      return { comparator: log.comparator };
    },
    async updateDraft() {
      if (!failure && !pending) return { skipped: true };
      const intent =
        pending ?? intentFor(base, ticket, branch, log.finding, edit);
      let head;
      if (!pending) {
        baseline(api, base);
        assert.equal(inspect(api, base, ticket), branch);
        assert.equal(
          status(ticket.head, results(api, ticket.head)).failure?.id,
          failure.id,
        );
        head = await sendOnce(services, ticket, intent, edit.content);
        if (head === undefined) log.recovery = "missing-reply";
      }
      if (head === undefined) {
        record("reconcile", "reading");
        head = await observedHead(api, ticket, attempts);
      }
      assert.match(head, /^[a-f0-9]{40}$/);
      next = { ...ticket, head };
      assert.equal(inspect(api, base, next), branch);
      verifyCommit(api, intent, head, headline);
      assert.equal(
        digest(services.read(head, log.finding.path)),
        intent.contentHash,
      );
      log.corrected = head;
      if (log.recovery) record("reconcile", "matched");
      return { head };
    },
    async recheck() {
      const final = next ?? ticket;
      log.checks = await verifyPR(api, base, final, record, attempts);
      assert.equal(inspect(api, base, final), branch);
      return log.checks;
    },
  };
  await pipeline("quality-gate-recovery", jobs, record);
  log.verdict = "REVIEW";
  if (next) proof.pr = next;
  return log.checks;
}

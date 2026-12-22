import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { schedule, shift } from "./shift.mjs";

const read = id => JSON.parse(readFileSync(`runs/${id}/shift.json`));
const investigator = { getter: "getUTCDate", reason: "local getter shifts the day" };
const verifier = { leap: 1, month: -1, dst: 1, reason: "probe both directions" };
function fake(answer, prompts = []) {
  return (cmd, args, opts) => {
    assert.equal(cmd, "codex");
    assert.equal(opts.shell, false);
    assert.equal(opts.env.OPENAI_API_KEY, undefined);
    if (args[0] === "login") return { status: 0, stdout: "", stderr: "Logged in using ChatGPT\n" };
    assert.deepEqual(args.slice(0, 5), ["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check"]);
    assert.equal(args.at(-1), "-");
    assert.ok(opts.input.length < 1800);
    prompts.push(opts.input);
    writeFileSync(args.at(-2), JSON.stringify(answer(opts.input)));
    return { status: 0, stdout: "ignored" };
  };
}

test("absolute half-hour deadlines span six hours with distinct probes", () => {
  const queue = schedule(1234, false);
  assert.equal(new Set(queue.map(b => b.zone)).size, 13);
  assert.equal(new Set(queue.flatMap(b => b.cases)).size, 26);
  assert.deepEqual(queue.map(b => b.due), Array.from({ length: 13 }, (_, i) => 1234 + i * 1800000));
  assert.equal(queue.at(-1).due - queue[0].due, 21600000);
});

test("offline smoke uses failure evidence and independent decisions; finished runs are inert", async () => {
  const id = randomUUID(), prompts = [];
  const original = readFileSync("sample/billing.mjs", "utf8");
  const run = () => shift(id, true, fake(p => p.includes("assertions") ? investigator : verifier, prompts));
  const report = await run();
  assert.match(report, /ready for review/);
  assert.match(report, /\+  return new Date\(iso\).getUTCDate/);
  assert.equal(await run(), report);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /"expected":1,"actual":28/);
  assert.doesNotMatch(prompts[1], /getUTCDate|assertions|local getter/);
  const state = read(id);
  assert.equal(state.queue.length, 1);
  assert.deepEqual(state.queue[0].after.filter((_, i) => i >= 3 && i % 2).map(r => r.iso),
    ["2024-02-29T00:00:01.000Z", "2024-12-31T23:59:59.000Z", "2026-03-08T07:00:01.000Z"]);
  assert.equal(state.final.length, 10);
  assert.equal(readFileSync("sample/billing.mjs", "utf8"), original);
  await assert.rejects(shift(id, false, fake()), /mode mismatch/);
});

test("SIGKILL during verifier preserves diagnosis, deadline and charged attempt", async () => {
  const id = randomUUID();
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import { shift } from './shift.mjs';
    import { writeFileSync } from 'node:fs';
    const fake = ${fake};
    await shift('${id}', true, fake(prompt => {
      if (prompt.includes('boundaries')) process.kill(process.pid, 'SIGKILL');
      return ${JSON.stringify(investigator)};
    }));`],
    { encoding: "utf8", timeout: 15000 });
  assert.equal(child.signal, "SIGKILL", child.stderr);
  const partial = read(id), prompts = [];
  assert.equal(partial.used, 2);
  assert.deepEqual(partial.queue[0].investigator, investigator);
  const report = await shift(id, true, fake(() => verifier, prompts));
  assert.match(report, /retries: 1/);
  assert.equal(prompts.length, 1);
  assert.equal(read(id).used, 3);
  assert.equal(read(id).start, partial.start);
  assert.equal(read(id).queue[0].due, partial.queue[0].due);
});

test("API-key login cannot reach exec", async () => {
  const commands = [];
  const report = await shift(randomUUID(), true, (_, args) => {
    commands.push(args[0]);
    return { status: 0, stdout: "", stderr: "Logged in using an API key" };
  });
  assert.deepEqual(commands, ["login", "login"]);
  assert.match(report, /Hold:/);
});

test("invalid or abstaining proposals never reach executable verification", async () => {
  for (const getter of ["abstain", "process.exit(1)"]) {
    const id = randomUUID();
    const report = await shift(id, true, fake(() => ({ getter, reason: "unknown" })));
    assert.match(report, /Hold:/);
    assert.doesNotMatch(report, /```diff/);
    assert.equal(read(id).used, getter === "abstain" ? 1 : 2);
    assert.deepEqual(read(id).final, []);
  }
  await assert.rejects(shift("../bad", true, fake()), /Invalid run name/);
});

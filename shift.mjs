import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, agentStep,
  defineWorkflow, inputStep, outputStep } from "@future-agi/omega-core";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const root = fileURLToPath(new URL(".", import.meta.url));
const zones = ["America/Los_Angeles", "Asia/Kolkata", "Pacific/Kiritimati",
  "America/St_Johns", "Australia/Adelaide", "Pacific/Honolulu", "Asia/Kathmandu",
  "Europe/Berlin", "America/Sao_Paulo", "Pacific/Chatham", "Australia/Lord_Howe",
  "America/New_York", "Pacific/Pago_Pago"];

export function schedule(start, smoke) {
  return zones.slice(0, smoke ? 1 : 13).map((zone, i) => ({
    zone, due: start + i * 1_800_000, attempts: {},
    cases: ["00:15", "23:45"].map(time =>
      `${new Date(Date.UTC(2026, 2 + i, 1)).toISOString().slice(0, 10)}T${time}:00Z`),
  }));
}

const roles = {
  investigator: 'Investigate the failed billingDay assertions. Propose only a minimal getter substitution. Return JSON only: {"getter":"getUTCDate" or "abstain","reason":"short diagnosis"}. Abstain if local or ambiguous.',
  verifier: 'Independently select unseen UTC billing tests. For each boundary choose -1 or 1 second relative to it to stress date handling. Return JSON only: {"leap":1,"month":-1,"dst":1,"reason":"short rationale"}. Choose each sign yourself.',
};

function codex(prompt, cwd, output, spawn) {
  const { HOME, PATH, CODEX_HOME } = process.env;
  const options = { cwd, env: { HOME, PATH, CODEX_HOME }, encoding: "utf8",
    timeout: 10_000, maxBuffer: 4096, shell: false, killSignal: "SIGKILL" };
  const auth = spawn("codex", ["login", "status"], options);
  if (auth.status !== 0 || !/^Logged in using ChatGPT\s*$/im.test(auth.stdout + auth.stderr))
    throw Error("Existing Codex ChatGPT login required");
  if (Buffer.byteLength(prompt) > 1800) throw Error("Prompt too long");
  const result = spawn("codex", ["exec", "--ephemeral", "--sandbox", "read-only",
    "--skip-git-repo-check", "--ignore-user-config", "--no-subagents",
    "--disable", "shell_tool", "--disable", "unified_exec", "-c", 'web_search="disabled"',
    "-c", 'forced_login_method="chatgpt"', "--output-last-message", output, "-"],
    { ...options, timeout: 120_000, input: prompt, stdio: ["pipe", "ignore", "ignore"] });
  if (result.status !== 0 || !lstatSync(output).isFile() || statSync(output).size > 2048)
    throw Error("Codex failed or oversized response");
  return readFileSync(output, "utf8");
}

async function analyze(role, facts, generate) {
  const agent = { id: role, name: role, model: "codex-local", tools: [],
    instructions: `${roles[role]} Use only supplied data; no tools or commands.` };
  let called = false;
  const providers = new ProviderRegistry().register({
    id: agent.model, supports: ["text"],
    async generate({ messages }) {
      if (called) throw Error("Only one call per reservation");
      called = true;
      return { content: generate(messages.map(m => m.content).join("\n")) };
    },
  });
  const { workflow } = defineWorkflow({ id: role, name: role, steps: [inputStep(),
    agentStep("ask", agent, { inputFrom: "input.prompt" }),
    outputStep("final", { inputFrom: "nodes.ask.content" })] });
  const runner = new AgentWorkflowRunner({ runtime: new OmegaRuntime({ providers }), agents: [agent] });
  const result = await runner.run(workflow, { input: { prompt: JSON.stringify(facts) } });
  if (result.status !== "succeeded") throw Error("Agent failed");
  const answer = JSON.parse(result.output);
  if (typeof answer.reason !== "string" || !answer.reason.trim() || answer.reason.length > 400 ||
      !(role === "investigator" ? ["abstain", "getUTCDate"].includes(answer.getter)
        : ["leap", "month", "dst"].every(k => [-1, 1].includes(answer[k]))))
    throw Error("Invalid decision");
  return answer;
}

// Only trusted fixture code runs. ISO strings are data, never program fragments.
function probe(dir, zone, cases, module) {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { billingDay } from './${module}.mjs';
     console.log(JSON.stringify(process.argv.slice(1).map(billingDay)))`, ...cases],
    { cwd: dir, env: { TZ: zone }, encoding: "utf8", timeout: 5000 });
  if (result.status !== 0) throw Error(`Probe failed in ${zone}`);
  const actual = JSON.parse(result.stdout);
  return cases.map((iso, i) => ({ zone, iso, expected: Number(iso.slice(8, 10)), actual: actual[i] }));
}
const passes = row => row.expected === row.actual;
const fixture = `// Billing contracts use UTC calendar days.
export function billingDay(iso) {
  return new Date(iso).getDate();
}
`;

// Execute only the two pinned modules, never JavaScript read from a run folder.
export function replayBilling(original, candidate, before, final) {
  if (original !== fixture || candidate !== fixture.replace(".getDate()", ".getUTCDate()"))
    throw Error("Untrusted billing module");
  const dir = mkdtempSync(join(root, "runs", "billing-replay-"));
  try {
    writeFileSync(join(dir, "original.mjs"), fixture);
    writeFileSync(join(dir, "billing.mjs"), candidate);
    for (const [name, rows] of [["original", before], ["billing", final]]) {
      for (const [zone, cases] of Object.entries(Object.groupBy(rows, row => row.zone))) {
        if (zone !== "UTC" && !zones.includes(zone)) throw Error("Unknown zone");
        const measured = probe(dir, zone, cases.map(row => row.iso), name);
        if (measured.some((row, i) => row.expected !== cases[i].expected || row.actual !== cases[i].actual))
          throw Error("Billing replay mismatch");
      }
    }
    return { baseline: before.length, candidate: final.length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function boundaries(i) {
  const dst = new Date(Date.UTC(2026 + i, i % 2 ? 10 : 2, i % 2 ? 1 : 8, i % 2 ? 6 : 7));
  dst.setUTCDate(dst.getUTCDate() + (7 - dst.getUTCDay()) % 7);
  return { leap: `${2024 + 4 * i}-02-29T00:00:00Z`,
    month: new Date(Date.UTC(2025, i, 1)).toISOString(),
    dst: dst.toISOString() };
}

function verify(dir, batch, i) {
  const rows = probe(dir, batch.zone, batch.cases, "billing");
  for (const [key, date] of Object.entries(boundaries(i))) {
    const iso = new Date(Date.parse(date) + batch.verifier[key] * 1000).toISOString();
    rows.push(...probe(dir, key === "dst" ? "America/New_York" : batch.zone, [date, iso], "billing"));
  }
  return rows;
}

function report(state) {
  const rejected = state.queue.filter(b => b.rejected);
  const retries = state.queue.flatMap(b => Object.values(b.attempts)).filter(n => n > 1).length;
  const ready = !rejected.length && state.final.length && state.final.every(passes);
  return ["# NightGuard — " + (state.smoke ? "live smoke" : "night shift"),
    ready ? "UTC fix ready for review" : "Hold: insufficient evidence or failed verification",
    `Elapsed wall time: ${state.end - state.start} ms (${new Date(state.start).toISOString()} to ${new Date(state.end).toISOString()})`,
    `Calls reserved: ${state.used}/${state.limit}; retries: ${retries}; rejected candidates: ${rejected.length}`,
    "", "| Zone | Baseline failures | Candidate passes | Decision |", "|---|---|---|---|",
    ...state.queue.map(b => `| ${b.zone} | ${b.before?.filter(r => !passes(r)).length ?? "-"} | ${b.after?.filter(passes).length ?? "-"} | ${b.rejected || "verified"} |`),
    `Final checks passed: ${state.final.filter(passes).length}/${state.final.length}. See shift.json for assertions and agent decisions.`,
    ...(ready ? ["", "```diff", "--- a/sample/billing.mjs", "+++ b/sample/billing.mjs", "@@ -3 +3 @@",
      "-  return new Date(iso).getDate();", "+  return new Date(iso).getUTCDate();", "```"] : []), ""].join("\n");
}

export async function shift(name, smoke = false, spawn = spawnSync) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name ?? "")) throw Error("Invalid run name");
  const runs = join(root, "runs"), dir = join(runs, name);
  const file = key => join(dir, key);
  for (const path of [runs, dir]) {
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
    if (!lstatSync(path).isDirectory()) throw Error("Unsafe run directory");
  }
  function save(key, data) {
    writeFileSync(file(key + "." + process.pid + ".tmp"), data, { flag: "wx", flush: true });
    renameSync(file(key + "." + process.pid + ".tmp"), file(key));
  }
  const entries = readdirSync(dir);
  if (entries.some(key => lstatSync(file(key)).isSymbolicLink())) throw Error("Unsafe run file");
  if (!existsSync(file("shift.json")) && entries.some(key => !key.endsWith(".tmp")))
    throw Error("Use a fresh shift name");
  const start = Date.now();
  const state = existsSync(file("shift.json")) ? JSON.parse(readFileSync(file("shift.json"))) :
    { start, smoke, queue: schedule(start, smoke), used: 0, limit: smoke ? 4 : 52 };
  const checkpoint = () => {
    save("shift.json", JSON.stringify(state, null, 2));
    const batch = state.queue.findLast(b => b.started);
    const event = {
      time: new Date().toISOString(), runStart: new Date(state.start).toISOString(),
      zone: batch?.zone, calls: state.used, attempts: batch?.attempts,
      investigator: !!batch?.investigator, verifier: !!batch?.verifier,
      checked: batch?.after?.length, rejected: batch?.rejected,
      completed: state.queue.filter(b => b.after || b.rejected).length,
      finished: !!state.end
    };
    appendFileSync(file("events.jsonl"), JSON.stringify(event) + "\n", {flush:true});
  };
  if (state.smoke !== smoke || existsSync(file("state.json"))) throw Error("Run mode mismatch");
  if (!state.end) {
    checkpoint();
    const source = readFileSync(join(root, "sample/billing.mjs"), "utf8");
    if (source === fixture) save("original.mjs", source);
    else for (const batch of state.queue) batch.rejected = "Ambiguous contract or unsupported source";
    for (const [i, batch] of state.queue.entries()) {
      if (batch.rejected || batch.after) continue;
      while (Date.now() < batch.due) await sleep(Math.min(60_000, batch.due - Date.now()));
      batch.started ??= Date.now();
      batch.before ??= ["UTC", batch.zone].flatMap(zone => probe(dir, zone, batch.cases, "original"));
      checkpoint();
      if (!batch.before.filter(r => r.zone === "UTC").every(passes) || batch.before.every(passes))
        batch.rejected = "No reproducible timezone failure";
      for (const role of Object.keys(roles)) {
        if (batch.rejected || batch[role]) continue;
        const facts = role === "investigator" ? { source, assertions: batch.before } :
          { contract: "UTC calendar day", zone: batch.zone, dstZone: "America/New_York", boundaries: boundaries(i) };
        while ((batch.attempts[role] || 0) < 2 && state.used < state.limit) {
          batch.attempts[role] = (batch.attempts[role] || 0) + 1;
          state.used++;
          checkpoint(); // Charge before launch, including interrupted calls.
          const output = file(`answer-${state.used}.txt`);
          if (existsSync(output)) throw Error("Output already exists");
          try {
            batch[role] = await analyze(role, facts, prompt => codex(prompt, dir, output, spawn));
          } catch {
            continue;
          }
          break;
        }
        if (!batch[role]) batch.rejected = `${role} failed or budget exhausted`;
        else if (batch[role].getter === "abstain") batch.rejected = "Investigator abstained";
        checkpoint();
      }
      if (!batch.rejected) {
        save("billing.mjs", fixture.replace(".getDate()", ".getUTCDate()"));
        batch.after = verify(dir, batch, i);
        if (!batch.after.every(passes)) batch.rejected = "Candidate failed";
      }
      checkpoint();
    }
    state.final = [];
    if (state.queue.every(b => !b.rejected) && readFileSync(join(root, "sample/billing.mjs"), "utf8") === fixture) {
      save("billing.mjs", fixture.replace(".getDate()", ".getUTCDate()"));
      state.final = state.queue.flatMap((b, i) => verify(dir, b, i));
      state.final.push(...probe(dir, "UTC", state.queue.flatMap(b => b.cases), "billing"));
    }
    state.end = Date.now();
    checkpoint();
  }
  const text = report(state);
  if (!existsSync(file("morning.md"))) save("morning.md", text);
  return text;
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const smoke = args.includes("--smoke");
  const names = args.filter(arg => arg !== "--smoke");
  if (names.length > 1 || names[0]?.startsWith("-")) throw Error("Usage: node shift.mjs [name] [--smoke]");
  console.log(await shift(names[0] ?? (smoke ? "smoke" : "night"), smoke));
}

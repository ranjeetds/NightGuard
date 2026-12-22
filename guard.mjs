import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  tool,
  defineWorkflow,
  inputStep,
  toolStep,
  outputStep,
} from "@future-agi/omega-core";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  existsSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
  renameSync,
  copyFileSync,
} from "node:fs";
import { join } from "node:path";

if (process.argv[2] && !/^[a-zA-Z0-9_-]+$/.test(process.argv[2]))
  throw Error("Invalid run name");
const dir = join("runs", process.argv[2] || "demo");
mkdirSync(dir, { recursive: true });
const file = (name) => join(dir, name);
function save(name, data) {
  writeFileSync(file(name + ".tmp"), data);
  renameSync(file(name + ".tmp"), file(name));
}
function log(event) {
  appendFileSync(
    file("events.jsonl"),
    JSON.stringify({ time: new Date(), ...event }) + "\n",
  );
}
function probe(stage) {
  return ["UTC", "America/Los_Angeles", "Asia/Kolkata"].map((TZ) => {
    const result = spawnSync(process.execPath, [file("check.mjs")], {
      env: { TZ },
      encoding: "utf8",
      timeout: 5000,
    });
    const row = {
      stage,
      TZ,
      passed: result.status === 0,
      error: result.stderr?.slice(0, 320),
    };
    log(row);
    return row;
  });
}
const tools = new ToolRegistry();
const jobs = {
  baseline() {
    for (const name of ["billing.mjs", "check.mjs"])
      copyFileSync(join("sample", name), file(name));
    const rows = probe("baseline");
    save("baseline.json", JSON.stringify(rows));
    return { failures: rows.filter((x) => !x.passed).length };
  },
  repair() {
    const rows = JSON.parse(readFileSync(file("baseline.json")));
    if (!rows[0].passed || rows.every((x) => x.passed))
      throw Error("No timezone-dependent failure");
    const source = readFileSync("sample/billing.mjs", "utf8");
    save("billing.mjs", source.replace(".getDate()", ".getUTCDate()"));
    return { candidate: "getUTCDate" };
  },
  verify() {
    const rows = probe("verify");
    const before = JSON.parse(readFileSync(file("baseline.json")));
    const ok = rows.every((x) => x.passed);
    save(
      "morning.md",
      [
        "# NightGuard • Billing day",
        ok ? "UTC fix ready for review" : "Hold for investigation",
        "",
        "| Zone | Before | After |",
        "|---|---|---|",
        ...rows.map(
          (r, i) =>
            "| " + r.TZ + " | " + status(before[i]) + " | " + status(r) + " |",
        ),
        "",
        "Candidate in billing.mjs. Original source unchanged.",
      ].join("\n"),
    );
    return { ok };
  },
};
function status(row) {
  return row.passed ? "Pass" : "Fail";
}
for (const [name, execute] of Object.entries(jobs))
  tools.register(tool({ name, description: name, inputSchema: {}, execute }));
const flow = defineWorkflow({
  id: "nightguard",
  name: "NightGuard",
  steps: [
    inputStep(),
    ...Object.keys(jobs).map((k) => toolStep(k, k, { arguments: {} })),
    outputStep("final", { inputFrom: "nodes.verify.content" }),
  ],
}).workflow;
const runner = new AgentWorkflowRunner({
  runtime: new OmegaRuntime({ tools }),
  agents: [],
  onEvent(e) {
    if (e.kind !== "workflow.checkpointed") return;
    save("state.json", JSON.stringify(e.checkpoint));
    log({ next: e.checkpoint.nextNodeIds });
    if (
      process.argv.includes("--crash") &&
      e.checkpoint.nextNodeIds.includes("repair")
    )
      process.kill(process.pid, "SIGKILL");
  },
});
const checkpoint =
  existsSync(file("state.json")) &&
  JSON.parse(readFileSync(file("state.json")));
if (
  checkpoint &&
  !checkpoint.nextNodeIds.length &&
  existsSync(file("morning.md"))
)
  console.log("Already finished");
else {
  checkpoint
    ? await runner.resume(
        flow,
        { input: checkpoint.state.input },
        { checkpoint },
      )
    : await runner.run(flow, { input: { target: "billing" } });
  if (!existsSync(file("morning.md")))
    throw Error("Workflow ended without a report. Check the local run log.");
}
console.log("Review morning.md in the run directory.");

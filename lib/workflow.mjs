import { installed } from "./paths.mjs";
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
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

export async function pipeline(id, jobs, record) {
  const tools = new ToolRegistry();
  const keys = Object.keys(jobs);
  for (const [name, execute] of Object.entries(jobs)) {
    tools.register(
      tool({
        name,
        description: name,
        inputSchema: {},
        async execute() {
          record(name, "started");
          const output = await execute();
          record(name, "passed");
          return output;
        },
      }),
    );
  }
  const flow = defineWorkflow({
    id,
    name: id,
    steps: [
      inputStep(),
      ...keys.map((k) => toolStep(k, k, { arguments: {} })),
      outputStep("final", { inputFrom: "nodes." + keys.at(-1) + ".content" }),
    ],
  }).workflow;
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools }),
    agents: [],
  });
  const result = await runner.run(flow, { input: { id } });
  assert.equal(result.status, "succeeded", "Workflow held for review");
}

export function tirion(prompt) {
  return execFileSync(
    installed("tirion"),
    [
      "--mode",
      "ask",
      "--access",
      "manual",
      "--timeout",
      "90",
      "--prompt",
      prompt,
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 100000,
      maxBuffer: 2000000,
    },
  ).trim();
}

export async function sonarGate(
  project,
  revision,
  get = async (path) => {
    const response = await fetch("https://sonarcloud.io/api/" + path, {
      signal: AbortSignal.timeout(15000),
    });
    assert.ok(response.ok);
    return response.json();
  },
) {
  const { analyses } = await get(
    "project_analyses/search?project=" + encodeURIComponent(project) + "&ps=1",
  );
  assert.equal(
    analyses[0]?.revision,
    revision,
    "Missing or stale SonarQube scan",
  );
  const { projectStatus } = await get(
    "qualitygates/project_status?analysisId=" +
      encodeURIComponent(analyses[0].key),
  );
  assert.equal(projectStatus.status, "OK", "Quality gate did not pass");
  return { revision, analysis: analyses[0].key, status: projectStatus.status };
}

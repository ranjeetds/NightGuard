import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { installed } from "./paths.mjs";
import { tirion } from "./workflow.mjs";
import { homeRepo } from "./repair-lab.mjs";
import { journal } from "./gate-intent.mjs";
import { headline } from "./gate-recovery.mjs";

export function readBlob(api, sha, path) {
  const file = api("contents/" + path + "?ref=" + sha);
  assert(
    file.path === path &&
      file.type === "file" &&
      file.encoding === "base64" &&
      file.size <= 150000,
  );
  const bytes = Buffer.from(file.content, "base64");
  const source = bytes.toString("utf8");
  assert(
    file.size === bytes.length && Buffer.from(source).equals(bytes),
    "Incomplete source",
  );
  return source;
}
async function issue(number) {
  const url = new URL("https://sonarcloud.io/api/issues/search");
  url.search = new URLSearchParams({
    componentKeys: "ranjeetds_NightGuard",
    pullRequest: String(number),
    resolved: "false",
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  assert(response.ok, "SonarQube unavailable");
  const data = await response.json();
  assert(
    data.total === 1 && data.issues.length === 1,
    "A single open issue is required",
  );
  return data.issues[0];
}
export function mutation(branch, head, path, content) {
  return {
    query:
      "mutation Update($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}",
    variables: {
      input: {
        branch: { repositoryNameWithOwner: homeRepo, branchName: branch },
        expectedHeadOid: head,
        message: { headline },
        fileChanges: {
          additions: [
            { path, contents: Buffer.from(content).toString("base64") },
          ],
        },
      },
    },
  };
}
function commit(...fields) {
  const reply = JSON.parse(
    execFileSync(installed("gh"), ["api", "graphql", "--input", "-"], {
      input: JSON.stringify(mutation(...fields)),
      encoding: "utf8",
      timeout: 30000,
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );
  assert(!reply.errors);
  return reply.data.createCommitOnBranch.commit.oid;
}
export function services(api) {
  return {
    read: (sha, path) => readBlob(api, sha, path),
    issue,
    commit,
    ask: tirion,
    journal: journal(),
    reserve: ({ number, head }) =>
      writeFileSync(
        "runs/gate-" + number + "-" + head + ".lock",
        new Date().toISOString(),
        { mode: 0o600, flag: "wx", flush: true },
      ),
  };
}

import assert from "node:assert/strict";

export const required = [
  [12526, "SonarCloud Code Analysis"],
  [15368, "offline"],
];

export function requireChecks(sha, runs) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  return required.map(([app, name]) => {
    const matches = runs.filter(
      (r) => r.app?.id === app && r.name === name && r.head_sha === sha,
    );
    assert.ok(
      matches.length &&
        matches.every(
          (r) => r.status === "completed" && r.conclusion === "success",
        ),
      "Missing, pending or failed check: " + name,
    );
    return { name, url: matches[0].details_url };
  });
}

// A request can reach GitHub even when the client times out. Persist intent
// before the sole mutation. A subsequent invocation may only read remote state.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const digest = (text) => createHash("sha256").update(text).digest("hex");

export function journal(directory = "runs") {
  function file({ number, head }) {
    assert(Number.isSafeInteger(number) && number > 0);
    assert.match(head, /^[a-f0-9]{40}$/);
    assert(lstatSync(directory).isDirectory());
    return join(directory, "gate-" + number + "-" + head + ".intent.json");
  }
  return {
    save(ticket, intent) {
      writeFileSync(file(ticket), JSON.stringify(intent) + "\n", {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
    },
    load(ticket) {
      const path = file(ticket);
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info) return undefined;
      assert(info.isFile(), "Invalid gate journal");
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        assert(fstatSync(fd).size <= 4096);
        const intent = JSON.parse(readFileSync(fd, "utf8"));
        assert(intent?.version === 1, "Unrecognized gate journal");
        return intent;
      } finally {
        closeSync(fd);
      }
    },
  };
}

// Only a missing response permits polling. Never send the mutation twice.
export async function sendOnce(services, ticket, intent, content) {
  services.journal.save(ticket, intent);
  try {
    const sha = await services.commit(
      intent.branch,
      ticket.head,
      intent.finding.path,
      content,
    );
    if (sha != null) return sha;
  } catch {
    // GitHub may have accepted the edit. Read the draft and verify the commit.
    return undefined;
  }
}

export async function observedHead(api, ticket, attempts) {
  const limit = Math.min(3, attempts);
  for (let i = 0; i < limit; i++) {
    if (i) await delay(1000 * i);
    let pr;
    try {
      pr = api("pulls/" + ticket.number);
    } catch (error) {
      if (i + 1 === limit) throw error;
      continue;
    }
    const sha = pr.head.sha;
    assert.match(sha, /^[a-f0-9]{40}$/);
    if (sha !== ticket.head) return sha;
  }
  throw Error(
    "No matching commit visible. Retry the original watcher read-only.",
  );
}

export function verifyCommit(api, intent, sha, headline) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.notEqual(sha, intent.parent);
  const result = api("commits/" + sha);
  assert.equal(result.sha, sha);
  assert.equal(result.author?.login, "ranjeetds");
  assert.equal(result.commit.verification?.verified, true);
  assert.equal(result.commit.message.trimEnd(), headline);
  assert.deepEqual(
    result.parents.map((p) => p.sha),
    [intent.parent],
  );
  assert.equal(result.files.length, 1);
  const [file] = result.files;
  assert.equal(file.filename, intent.finding.path);
  assert.equal(file.status, "modified");
  assert.equal(file.additions, 1);
  assert.equal(file.deletions, 1);
}

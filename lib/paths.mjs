import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { statSync, lstatSync, realpathSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

// Only installed tools at known absolute locations, never an ambient PATH lookup.
export function installed(name) {
  const folders = [
    "/usr/bin",
    "/usr/local/bin",
    "/opt/homebrew/bin",
    join(homedir(), ".local/bin"),
  ];
  assert.ok(["tirion", "gh"].includes(name));
  for (const folder of folders) {
    const file = join(folder, name);
    const info = statSync(file, { throwIfNoEntry: false });
    if (
      info?.isFile() &&
      !(info.mode & 0o022) &&
      [0, process.getuid()].includes(info.uid)
    )
      return realpathSync(file);
  }
  throw Error("Missing trusted installation of " + name);
}

export function runFolder(name) {
  const root = resolve("runs");
  assert.ok(lstatSync(root).isDirectory());
  const found = readdirSync(root, { withFileTypes: true }).find(
    (entry) => entry.isDirectory() && entry.name === name,
  );
  assert.ok(found && /^[a-zA-Z0-9_-]+$/.test(found.name), "Unknown run");
  const path = join(root, found.name);
  assert.equal(realpathSync(path), path);
  return path;
}

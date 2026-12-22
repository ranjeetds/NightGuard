// Runs in a fresh child per host zone. The parent validates the module first.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [project] = Object.values(
  await import(pathToFileURL(resolve("candidate.mjs"))),
);
const inputs = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(JSON.stringify(inputs.map((iso) => project(iso))));

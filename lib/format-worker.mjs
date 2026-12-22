// Import only trusted local formatters, in a separate process with minimal privileges.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const { entries, instants, directives, controls } = JSON.parse(
  readFileSync(0, "utf8"),
);
const results = [],
  errors = [];
function attempt(fn) {
  try {
    return fn();
  } catch {
    return undefined;
  }
}
const sample = "2023-07-19T03:27:11.000Z";
function probe(fn, label, entry) {
  const styles = [(m, d) => fn(m, d), (m, d) => fn(d, m), (m, d) => fn(m)(d)];
  const test = "%Y-%m-%d";
  const style = styles.findIndex((f) =>
    /^2023-07-(18|19)$/.test(attempt(() => f(test, new Date(sample)))),
  );
  if (style < 0) return;
  const run = styles[style];
  const supported = directives.filter((k) =>
    /^[+-]?\d{1,12}$/.test(attempt(() => run("%" + k, new Date(sample)))),
  );
  const mask = supported.map((k) => "%" + k).join("|");
  const rows = instants.map((iso) => {
    const value = attempt(() => run(mask, new Date(iso)));
    if (typeof value !== "string" || value.length > 400) return null;
    return value.split("|");
  });
  results.push({
    entry,
    label,
    signature: ["format,date", "date,format", "curried"][style],
    clock: controls.map((iso) =>
      attempt(() => run("%Y|%m|%d|%H|%M|%S", new Date(iso))),
    ),
    supported,
    rows,
  });
}
for (const entry of entries) {
  try {
    const mod = await import(pathToFileURL(entry).href);
    const seen = new Set();
    for (const obj of [mod, mod.default]) {
      if (!obj) continue;
      for (const [name, fn] of Object.entries(obj)) {
        if (typeof fn !== "function" || seen.has(fn)) continue;
        if (!/^(default|.*format.*|.*strftime.*|strtime)$/i.test(name))
          continue;
        seen.add(fn);
        probe(fn, name, entry);
        if (typeof fn.utc === "function") {
          const utc = attempt(() => fn.utc());
          if (typeof utc === "function") probe(utc, name + ".utc()", entry);
        }
      }
    }
  } catch (e) {
    errors.push({ entry, code: e.code || e.name });
  }
}
process.stdout.write(JSON.stringify({ results, errors }));

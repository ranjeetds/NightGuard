import { readFileSync } from "node:fs";
const css = readFileSync(new URL("./morning.css", import.meta.url), "utf8");
const safe = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const time = (ms) => new Date(ms + 19800000).toISOString().slice(11, 19);
const day = (ms) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(ms);
const stamp = (ms) => day(ms) + " · " + time(ms);
const count = (b) =>
  b.before?.filter((r) => r.actual !== r.expected).length ?? 0;
const hit = (b) =>
  !b.rejected &&
  b.after?.length &&
  b.after.every((r) => r.actual === r.expected);
const box = (k, v, desc) =>
  `<div><dt>${k}</dt><dd>${safe(v)}</dd><small>${safe(desc)}</small></div>`;
const repo = "https://github.com/ranjeetds/NightGuard";
function batch(b) {
  const state = hit(b)
    ? "Passed"
    : b.rejected || b.after
      ? "Hold"
      : b.started
        ? "Running"
        : "Due";
  const attempts = b.attempts ?? {};
  const rows = [
    ["Baseline", b.before],
    ["Candidate", b.after],
  ]
    .flatMap(([phase, items]) =>
      (items ?? []).map(
        (r) =>
          `<tr class="${r.actual === r.expected ? "" : "miss"}"><td>${phase}</td><td>${safe(r.zone)}</td><td>${safe(r.iso)}</td><td>${safe(r.expected)}</td><td>${safe(r.actual)}</td></tr>`,
      ),
    )
    .join("");
  return `<details><summary><span>${time(b.started ?? b.due)}</span><strong>${safe(b.zone.replaceAll("_", " "))}</strong><span class="baseline">${b.before ? count(b) + " wrong" : "—"}</span><span class="status ${state}">${hit(b) ? b.after.length + " passed" : state}</span></summary>
 <div class="more">${b.rejected ? `<p class="miss">${safe(b.rejected)}</p>` : ""}
 ${["investigator", "verifier"].map((k) => (b[k] ? `<p><b>${k} × ${safe(attempts[k])}</b> ${safe(b[k].reason)}</p>` : "")).join("")}
 ${rows ? `<div class="scroll"><table><thead><tr><th>Phase</th><th>Host</th><th>Instant · UTC</th><th>Expected</th><th>Actual</th></tr></thead><tbody>${rows}</tbody></table></div>` : "This batch has no observations yet."}</div></details>`;
}
function status(p) {
  if (p.verdict === "PREVIEW")
    return [
      "Running",
      "The shift is still running",
      "Wait for the final replay and Tirion review. The original billing file is unchanged.",
    ];
  if (
    p.verdict === "REVIEW" &&
    p.night &&
    p.rerun?.candidate === p.night.final &&
    p.mainGate?.status === "OK" &&
    p.mainGate.revision === p.revision &&
    p.policy &&
    p.tirion === "REVIEW"
  )
    return [
      "Passed",
      "Review the UTC change",
      "Confirm that invoices follow the UTC calendar. If they do, run the application tests on the candidate before approving it.",
    ];
  return [
    "Hold",
    "Hold the change",
    "Keep the original billing code. Inspect the last step and the affected batches before retrying.",
  ];
}
function calendar(row, original = false) {
  if (!row) return "—";
  const when = new Date(row.iso);
  const label = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: original ? row.zone : "UTC",
  });
  const parts = label.formatToParts(when);
  if (Number(parts.find((x) => x.type === "day").value) !== row.actual)
    return safe(row.actual);
  return label.format(when);
}
function trace(p) {
  const steps = p.steps ?? [];
  const last = steps.at(-1);
  const base =
    p.revision && /^[a-f0-9]{40}$/.test(p.revision)
      ? `<a href="${repo}/commit/${p.revision}">${p.revision.slice(0, 7)}</a>`
      : "Pending";
  return `<aside><h3>Review trail</h3><dl>
 <div><dt>Evidence replay</dt><dd>${p.rerun ? safe(p.rerun.candidate) + " matched" : "Pending"}</dd></div>
 <div><dt>NightGuard base</dt><dd>${base}</dd></div>
 <div><dt>Main checks</dt><dd>${p.policy ? "Passed" : "Pending"}</dd></div>
 <div><dt>SonarQube on base</dt><dd>${p.mainGate?.status === "OK" ? "Passed" : last?.step === "sonar" ? "Unverified" : "Pending"}</dd></div>
 <div><dt>Tirion decision</dt><dd>${safe(p.tirion ?? "Pending")}</dd></div>
 </dl><p>${last ? "Last step · " + safe(last.step) + " " + safe(last.status === "started" ? "incomplete" : last.status) : "Review starts after all 13 batches finish."}</p><p>Candidate only. No automatic merge.</p></aside>`;
}
export function render(s, events, p) {
  const [tone, title, action] = status(p);
  const rows = s.queue,
    passed = rows.filter(hit);
  const drift = rows.reduce((n, b) => n + count(b), 0);
  const checks = passed.reduce((n, b) => n + b.after.length, 0);
  const retries = rows
    .flatMap((b) => Object.values(b.attempts ?? {}))
    .reduce((n, x) => n + Math.max(0, x - 1), 0);
  const last = Date.parse(events.at(-1).time);
  const example = rows.find((b) => count(b) > 0);
  const wrong = example?.before.find((r) => r.actual !== r.expected);
  const fixed = example?.after?.find(
    (r) => r.iso === wrong?.iso && r.zone === wrong.zone,
  );
  const invoice = wrong
    ? `<div class="case"><small>${safe(wrong.zone.replaceAll("_", " "))} · ${safe(wrong.iso.replace("T", " ").replace("Z", " UTC"))}</small>
 <div class="compare"><div>Original <b>${calendar(wrong, true)}</b></div><span>→</span><div>Candidate <b>${calendar(fixed)}</b></div><div>UTC contract <b>${calendar({ ...wrong, actual: wrong.expected })}</b></div></div></div>`
    : "";
  const duration = Math.floor((last - Date.parse(events[0].time)) / 1000);
  const elapsed =
    Math.floor(duration / 3600) +
    "h " +
    (Math.floor(duration / 60) % 60) +
    "m " +
    (duration % 60) +
    "s";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NightGuard · Morning review</title><style>${css}</style></head><body>
 <main><header><strong><i></i>NightGuard</strong><span>Morning report</span><small>${stamp(last)} IST</small></header>
 <section class="hero"><span class="flag ${tone}">${tone === "Running" ? "Live snapshot" : tone === "Passed" ? "Human review" : "Hold"}</span><h1>${title}</h1><p>${action}</p></section>
 <dl class="stats">${box("Zones verified", passed.length + " / " + rows.length, elapsed + " logged")}${box("Baseline errors", drift, "Wrong invoice days")}${box(p.night ? "Final checks" : "Batch checks", p.night ? p.night.final : checks, p.night ? p.night.controls + " UTC controls included" : "Passed in verified batches")}${box("Retries", retries, s.used + " calls reserved")}</dl>
 <div class="track">${rows.map((b) => `<i class="${hit(b) ? "done" : b.rejected ? "stopped" : ""}" title="${safe(b.zone)}"></i>`).join("")}</div>
 <div class="legend"><span>Started ${stamp(s.start)}</span><span>${s.end ? "Ended " + stamp(s.end) : "Last due " + stamp(rows.at(-1).due)} IST</span></div>
 <section class="cards"><article><small>Sample invoice · UTC billing</small><h2>${wrong ? "One timestamp, two dates" : "How the date is chosen"}</h2>${invoice}
 <pre><span>−  new Date(iso).getDate()</span>\n<span>+  new Date(iso).getUTCDate()</span></pre>
 <p>The first line reads the host’s calendar. The proposed line uses the UTC date regardless of where the service runs.</p></article>${trace(p)}</section>
 <section><h2>Batch evidence</h2><p>Open a time zone to inspect both agents’ decisions and each comparison. Start times are in IST.</p>
 <div class="ledger">${rows.map(batch).join("")}</div></section>
 <footer><span>NightGuard · Ranjeet Dhumal</span><a href="${repo}">Source</a><a href="${repo}/pull/5">Separate strftime repair ↗</a></footer></main></body></html>`;
}

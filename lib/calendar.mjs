import { dates } from "./dates.mjs";

export const zones = [
  "UTC",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Pacific/Chatham",
  "Australia/Lord_Howe",
  "Pacific/Honolulu",
  "Australia/Adelaide",
  "America/St_Johns",
  "Pacific/Kiritimati",
  "America/Sao_Paulo",
  "Pacific/Pago_Pago",
];
const DAY = 86400000;
export function corpus() {
  const rows = [];
  for (let day = Date.UTC(2024, 0, 1); day < Date.UTC(2026, 0, 1); day += DAY) {
    for (const minutes of [15, 1425])
      rows.push(new Date(day + minutes * 60000).toISOString());
  }
  return dates(rows.join("\n"));
}
export function oracle(zone) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    calendar: "gregory",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const pad = (v, n = 2) => String(v).padStart(n, "0");
  return (time) => {
    const p = Object.fromEntries(
      fmt.formatToParts(time).map((x) => [x.type, +x.value]),
    );
    const { year: y, month: m, day: d, hour: h, minute: i, second: s } = p;
    const civil = Date.UTC(y, m - 1, d),
      jan = Date.UTC(y, 0, 1);
    const j = (civil - jan) / DAY + 1,
      w = new Date(civil).getUTCDay(),
      u = w || 7;
    const thursday = civil + (4 - u) * DAY,
      G = new Date(thursday).getUTCFullYear();
    const V = 1 + Math.floor((thursday - Date.UTC(G, 0, 1)) / (7 * DAY));
    const offset = (Date.UTC(y, m - 1, d, h, i, s) - time.getTime()) / 60000,
      a = Math.abs(offset);
    return {
      Y: String(y),
      m: pad(m),
      d: pad(d),
      H: pad(h),
      M: pad(i),
      S: pad(s),
      j: pad(j, 3),
      u: String(u),
      w: String(w),
      U: pad(Math.floor((j + 6 - w) / 7)),
      W: pad(Math.floor((j + 7 - u) / 7)),
      V: pad(V),
      G: String(G),
      z: (offset < 0 ? "-" : "+") + pad(Math.floor(a / 60)) + pad(a % 60),
      s: String(Math.floor(time.getTime() / 1000)),
    };
  };
}

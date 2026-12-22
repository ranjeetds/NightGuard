import { parse } from "acorn";
import { oracle } from "./calendar.mjs";

export const controls = [
  "2022-02-08T06:37:29.000Z",
  "2023-07-19T03:27:11.000Z",
];
export function calibrate(label, measurements) {
  const modes = /utc/i.test(label) ? ["UTC"] : ["UTC", "local"];
  const possible = modes.filter((mode) =>
    measurements.every(({ zone, clock }) => {
      const expected = oracle(mode === "UTC" ? "UTC" : zone);
      return controls.every((iso, i) => {
        const p = expected(new Date(iso));
        return clock[i] === [p.Y, p.m, p.d, p.H, p.M, p.S].join("|");
      });
    }),
  );
  return possible.length === 1 ? possible[0] : null;
}
// Locate likely formatter branches for review. Never treat a text match as proof.
export function sites(source, token) {
  let tree;
  try {
    tree = parse(source, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
    });
  } catch {
    return [];
  }
  const stack = [tree],
    spans = [];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (
      node.type === "SwitchCase" &&
      [token, "%" + token, token.charCodeAt(0)].includes(node.test?.value)
    ) {
      spans.push([node.loc.start.line, node.loc.end.line]);
    }
    stack.push(...Object.values(node));
  }
  return spans;
}

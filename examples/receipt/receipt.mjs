import { readFileSync } from 'node:fs';

const { queue, final } = JSON.parse(readFileSync(new URL('./reel.json', import.meta.url), 'utf8'));
const totals = new Map();
let retries = 0;
for (const { attempts } of queue) {
  for (const [agent, count] of Object.entries(attempts)) {
    totals.set(agent, (totals.get(agent) ?? 0) + count);
    retries += Math.max(0, count - 1);
  }
}

for (const [agent, count] of totals) console.log(`${agent} attempts: ${count}`);
console.log(`Retries: ${retries}`);
const passed = final.filter(({ actual, expected }) => actual === expected).length;
console.log(`Passing final assertions: ${passed}/${final.length}`);

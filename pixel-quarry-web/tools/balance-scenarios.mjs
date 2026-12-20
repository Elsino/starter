// Runs the balance bot for several profiles and seeds in parallel and prints a table.
// Usage: node tools/balance-scenarios.mjs [minutes=90] [seeds=3] [profiles=baseline,drill,bomb,auto,casual]
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const minutes = Number(process.argv[2] || 90);
const nSeeds = Number(process.argv[3] || 3);
const profiles = (process.argv[4] || 'baseline,drill,bomb,auto,casual').split(',');
const seeds = Array.from({ length: nSeeds }, (_, i) => 20261220 + i * 7919);
const bot = fileURLToPath(new URL('./balance.mjs', import.meta.url));

const jobs = profiles.flatMap((p) => seeds.map((s) => [p, s]));
const results = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const [p, s] = jobs[next++];
    const out = await new Promise((done) => {
      let text = '';
      const child = spawn(process.execPath, [bot, String(minutes), String(s), p, '--quiet']);
      child.stdout.on('data', (d) => { text += d; });
      child.on('close', () => done(text));
    });
    try { results.push(JSON.parse(out.trim().split('\n').pop())); } catch { results.push({ profile: p, seed: s, error: out.slice(-300) }); }
  }
}
await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, worker));

const median = (a) => { const b = a.filter((x) => x != null).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
console.log('profile   seeds  won  median-min  worst-min  worst-gap  floors-done');
for (const p of profiles) {
  const rs = results.filter((r) => r.profile === p && !r.error);
  const won = rs.filter((r) => r.won);
  console.log(`${p.padEnd(9)} ${String(rs.length).padStart(5)}  ${String(won.length).padStart(3)}  ${String(median(won.map((r) => r.won)) ?? '-').padStart(10)}  ${String(won.length ? Math.max(...won.map((r) => r.won)) : '-').padStart(9)}  ${String(median(rs.map((r) => r.worstGap))).padStart(9)}  ${median(rs.map((r) => r.floors.length))}`);
}
for (const r of results) if (r.error) console.log('error', r.profile, r.seed, r.error);
console.log(JSON.stringify(results));

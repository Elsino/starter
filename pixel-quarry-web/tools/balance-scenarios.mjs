// Runs the balance bot for several profiles and seeds in parallel, prints a table and checks
// the cave-in tuning gates against every run.
// Usage: node tools/balance-scenarios.mjs [minutes=90] [seeds=7,99,1234 | count] [profiles=baseline,casual,auto,drill,bomb]
//        node tools/balance-scenarios.mjs --dir <folder of saved balance.mjs JSON lines>
// A plain number for seeds picks that many seeds from 20261220 on. Exit code 1 if a hard gate fails.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Time to the core (min) and worst gap between floors (min) before cave-ins were reworked,
// measured with the same bot and seeds. Pace gates compare against these.
const BEFORE = {
  baseline: { 7: [44.7, 7.2], 99: [41.9, 6.2], 1234: [40.7, 5.4], 11: [46.8, 7.1], 23: [42.9, 6.8], 42: [40.4, 5.6], 77: [43.6, 6.6], 2024: [48.5, 8.7] },
  casual: { 7: [64.8, 20.3], 99: [55.6, 15.3], 1234: [50.8, 9.0], 11: [50.5, 7.2], 23: [56.4, 10.9], 42: [39.7, 6.4], 77: [53.7, 8.4], 2024: [67.6, 10.3] },
  auto: { 7: [58.3, 10.3], 99: [49.0, 7.2], 1234: [48.1, 8.5] },
  drill: { 7: [23.9, 2.8], 99: [29.6, 3.9], 1234: [26.8, 4.8] },
  bomb: { 7: [39.6, 5.3], 99: [36.9, 4.8], 1234: [46.1, 9.8] },
};

const argv = process.argv.slice(2);
let results = [];
if (argv[0] === '--dir') {
  for (const f of readdirSync(argv[1]).filter((n) => n.endsWith('.json')).sort()) {
    try { results.push(JSON.parse(readFileSync(`${argv[1]}/${f}`, 'utf8').trim().split('\n').pop())); } catch { /* skip */ }
  }
} else {
  const minutes = Number(argv[0] || 90);
  const seedArg = argv[1] || '7,99,1234';
  const seeds = /^\d+$/.test(seedArg) && Number(seedArg) < 50
    ? Array.from({ length: Number(seedArg) }, (_, i) => 20261220 + i * 7919) : seedArg.split(',').map(Number);
  const profiles = (argv[2] || 'baseline,casual,auto,drill,bomb').split(',');
  const bot = fileURLToPath(new URL('./balance.mjs', import.meta.url));
  const jobs = profiles.flatMap((p) => seeds.map((s) => [p, s]));
  let next = 0;
  const worker = async () => {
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
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, worker));
}

const median = (a) => { const b = a.filter((x) => x != null).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
const pct = (x) => `${Math.round(100 * x)}%`;
const profiles = [...new Set(results.map((r) => r.profile))];

console.log('profile   seeds  won  median-min  worst-min  worst-gap  floors-done');
for (const p of profiles) {
  const rs = results.filter((r) => r.profile === p && !r.error);
  const won = rs.filter((r) => r.won);
  console.log(`${p.padEnd(9)} ${String(rs.length).padStart(5)}  ${String(won.length).padStart(3)}  ${String(median(won.map((r) => r.won)) ?? '-').padStart(10)}  ${String(won.length ? Math.max(...won.map((r) => r.won)) : '-').padStart(9)}  ${String(median(rs.map((r) => r.worstGap))).padStart(9)}  ${median(rs.map((r) => r.floors.length))}`);
}

// Gates: [name, hard?, check(run) -> [ok, shown value] | falsy when it does not apply]. The cave-in, economy and
// seal targets are set for the baseline, casual and auto players; pace and warnings apply to every profile.
const TUNED = new Set(['baseline', 'casual', 'auto']);
const per40 = (r, v) => v * 40 / (r.minutes || r.won || 90);
const total = (r) => r.caveIns.wild + r.caveIns.controlled;
const GATES = [
  ['core <= 90 min', true, (r) => [r.won != null && r.won <= 90, r.won ?? 'none']],
  ['floor 1 < 2 min', true, (r) => [r.floors[0] < 2, r.floors[0]]],
  ['gap <= 8 min', false, (r) => [r.worstGap <= 8, r.worstGap]],
  ['gap <= +30% before', false, (r) => { const b = BEFORE[r.profile]?.[r.seed]; return b && [r.worstGap <= Math.max(b[1] * 1.3, 8), `${r.worstGap}/${b[1]}`]; }],
  ['cave-ins 60-150 /40', true, (r) => { if (!TUNED.has(r.profile)) return null; const v = per40(r, total(r)); return [v >= 60 && v <= 150, v.toFixed(0)]; }],
  ['cave-ins 70-130 /40', false, (r) => { if (!TUNED.has(r.profile)) return null; const v = per40(r, total(r)); return [v >= 70 && v <= 130, v.toFixed(0)]; }],
  ['wild 25-70 /40', false, (r) => { if (!TUNED.has(r.profile)) return null; const v = per40(r, r.caveIns.wild); return [v >= 25 && v <= 70, v.toFixed(0)]; }],
  ['controlled share', false, (r) => {
    const min = { baseline: 0.3, casual: 0.1 }[r.profile];
    return min != null && [r.caveIns.controlled / total(r) >= min, pct(r.caveIns.controlled / total(r))];
  }],
  ['fins 20-50%', false, (r) => { if (!TUNED.has(r.profile)) return null; const v = r.caveIns.fin / total(r); return [v >= 0.2 && v <= 0.5, pct(v)]; }],
  ['woken roofs >= 10%', false, (r) => { if (!TUNED.has(r.profile)) return null; const v = r.caveIns.woke / total(r); return [v >= 0.1, pct(v)]; }],
  ['tremors 15-40', false, (r) => r.profile === 'baseline' && [r.tremors >= 15 && r.tremors <= 40, r.tremors]],
  ['demolition <= 20%', false, (r) => TUNED.has(r.profile) && [r.demolitionShare <= 0.2, pct(r.demolitionShare)]],
  ['rubble <= 20% of mined', false, (r) => TUNED.has(r.profile) && [r.rubbleShare <= 0.2, pct(r.rubbleShare)]],
  ['cannon buried < 5%', false, (r) => { if (!TUNED.has(r.profile)) return null; const v = r.cannonSec ? r.cannonBuriedSec / r.cannonSec : 0; return [v < 0.05, pct(v)]; }],
  ['seal median 15-60 s', false, (r) => {
    const m = median(r.sealArmToBreakSec);
    return r.profile === 'baseline' && m != null && [m >= 15 && m <= 60, m];
  }],
  ['seal worst < 150 s', false, (r) => r.profile === 'baseline' && r.sealArmToBreakSec.length && [Math.max(...r.sealArmToBreakSec) < 150, Math.max(...r.sealArmToBreakSec)]],
  ['seal impact <= 15%', false, (r) => [r.sealImpactShare <= 0.15, pct(r.sealImpactShare)]],
  ['warned >= 2.75 s', true, (r) => [r.warned.ok === r.warned.wild, `${r.warned.ok}/${r.warned.wild}`]],
  ['strain < 0.3 ms', false, (r) => [r.strainMsAvg < 0.3, r.strainMsAvg]],
  ['pace +10..25% before', false, (r) => {
    const b = BEFORE[r.profile]?.[r.seed];
    return r.profile === 'baseline' && b && r.won && [r.won >= b[0] * 1.1 && r.won <= b[0] * 1.25, `${r.won}/${b[0]}`];
  }],
  ['not > 25% faster than baseline', false, (r) => {
    const base = results.find((x) => x.profile === 'baseline' && x.seed === r.seed && x.won);
    return r.profile !== 'baseline' && base && r.won && [r.won >= base.won * 0.75, `${r.won}/${base.won}`];
  }],
];

let hardFail = 0;
console.log('\ngate                            run              result');
for (const r of results.filter((x) => !x.error && x.caveIns)) {
  for (const [name, hard, check] of GATES) {
    const res = check(r);
    if (!res) continue;
    const [ok, shown] = res;
    if (!ok && hard) hardFail++;
    if (!ok) console.log(`${(hard ? 'FAIL ' : 'miss ') + name}`.padEnd(32), `${r.profile}-${r.seed}`.padEnd(16), shown);
  }
}
const pass = (name) => {
  const [, , check] = GATES.find((g) => g[0] === name);
  const rs = results.filter((x) => !x.error && x.caveIns).map(check).filter(Boolean);
  return `${rs.filter(([ok]) => ok).length}/${rs.length}`;
};
console.log('\ngate summary (passing runs / runs it applies to)');
for (const [name, hard] of GATES) console.log(`  ${hard ? '*' : ' '} ${name.padEnd(32)} ${pass(name)}`);
for (const r of results) if (r.error) { console.log('error', r.profile, r.seed, r.error); hardFail++; }
console.log(JSON.stringify(results));
process.exitCode = hardFail ? 1 : 0;

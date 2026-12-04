// Reads every trades-*.json.gz from the full-market test and writes results.json and RESULTS.md:
// each strategy's record on tradeable stocks, split into training years (FY 2017-18 to 2022-23) and untouched
// test years (FY 2023-24 onwards), by liquidity group and by market trend, plus a 5-open-trades portfolio view.
// Usage: node research/full/summarise.mjs <dir with trades-*.json.gz> [out-dir]
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { STRATEGY_NAMES } from './replay.mjs';

const dir = process.argv[2] || '.', outDir = process.argv[3] || dir;
let trades = [];
const metas = [];
for (const f of readdirSync(dir)) {
  if (/^trades-\d+\.json\.gz$/.test(f)) trades = trades.concat(JSON.parse(gunzipSync(readFileSync(join(dir, f)))));
  if (/^meta-\d+\.json$/.test(f)) metas.push(JSON.parse(readFileSync(join(dir, f), 'utf8')));
}
const TEST_FROM = '2023-24';
const LIQ = [['Large (₹50 cr+/day)', 50, Infinity], ['Mid (₹5–50 cr/day)', 5, 50], ['Small (₹1–5 cr/day)', 1, 5], ['Thin (under ₹1 cr/day)', 0, 1]];
// Risk per share as a share of price (r = return / risk): under 0.5% is not a real stop (one tick of noise),
// over 15% is too wide, and |r| over 15 is a price-data glitch
const riskOk = t => { if (t.r === 0) return true; const rf = Math.abs(t.ret / t.r); return rf >= 0.005 && rf <= 0.15 && Math.abs(t.r) <= 15; };
const tradeable = t => t.liq != null && t.liq >= 1 && t.px >= 20 && riskOk(t);   // can be bought and sold without moving the price much
const stats = list => {
  if (!list.length) return null;
  let s = 0, w = 0, gw = 0, gl = 0; for (const t of list) { s += t.r; if (t.r > 0) { w++; gw += t.r; } else gl -= t.r; }
  return { n: list.length, avg: +(s / list.length).toFixed(3), win: +(w / list.length).toFixed(3), pf: gl ? +(gw / gl).toFixed(2) : null, total: +s.toFixed(1), avgDays: +(list.reduce((a, t) => a + t.days, 0) / list.length).toFixed(1) };
};
// Portfolio of at most `cap` open trades, taken in signal order (most liquid first on the same day), 1R risk each
function portfolio(list, cap = 5) {
  const sorted = [...list].sort((a, b) => a.d.localeCompare(b.d) || (b.liq || 0) - (a.liq || 0));
  const open = [], taken = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].ed <= t.d) open.splice(i, 1);
    if (open.length >= cap || open.some(o => o.sym === t.sym)) continue;
    open.push(t); taken.push(t);
  }
  taken.sort((a, b) => a.ed.localeCompare(b.ed));
  let eq = 0, peak = 0, dd = 0; const fy = {};
  for (const t of taken) { eq += t.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); fy[t.fy] = (fy[t.fy] || 0) + t.r; }
  const yrs = Object.entries(fy).sort();
  return { n: taken.length, total: +eq.toFixed(1), dd: +dd.toFixed(1), posYears: yrs.filter(([, v]) => v > 0).length, years: yrs.length, byFY: Object.fromEntries(yrs.map(([k, v]) => [k, +v.toFixed(1)])) };
}

const byS = new Map();
for (const t of trades) { if (!byS.has(t.s)) byS.set(t.s, []); byS.get(t.s).push(t); }
const rows = [];
for (const [s, all] of byS) {
  const tr = all.filter(tradeable);
  const train = tr.filter(t => t.fy < TEST_FROM), test = tr.filter(t => t.fy >= TEST_FROM);
  const fys = {}; for (const t of tr) (fys[t.fy] = fys[t.fy] || []).push(t);
  const fyStats = Object.fromEntries(Object.entries(fys).sort().map(([k, v]) => [k, stats(v)]));
  const posFY = Object.values(fyStats).filter(x => x.avg > 0).length;
  const o = stats(tr), tn = stats(train), ts = stats(test);
  const liq = Object.fromEntries(LIQ.map(([name, lo, hi]) => [name, stats(all.filter(t => t.liq != null && t.liq >= lo && t.liq < hi && t.px >= 20 && riskOk(t)))]));
  const mkt = { up: stats(tr.filter(t => t.up)), down: stats(tr.filter(t => !t.up)) };
  // Tier: app rules (100+ trades, +0.10R, positive in half the years) AND it must still pay in the untouched test years
  let tier = 'Not proven';
  if (o && tn && ts) {
    if (o.n >= 100 && tn.avg >= 0.10 && ts.avg >= 0.05 && posFY >= Math.ceil(Object.keys(fyStats).length / 2)) tier = 'Proven';
    else if (o.n >= 30 && tn.avg > 0 && ts.avg > 0) tier = 'Watch';
  }
  rows.push({ id: s, name: STRATEGY_NAMES[s] || s, side: all[0].side, all: stats(all), tradeable: o, train: tn, test: ts, posFY, nFY: Object.keys(fyStats).length, fy: fyStats, liq, mkt,
    port5: portfolio(tr.filter(t => t.side !== 'short')), tier });
}
rows.sort((a, b) => (b.test?.avg ?? -9) + (b.train?.avg ?? -9) - ((a.test?.avg ?? -9) + (a.train?.avg ?? -9)));
const cover = { stocks: metas.reduce((a, m) => a + m.got, 0), listed: metas.reduce((a, m) => a + m.stocks, 0), short: metas.reduce((a, m) => a + m.short, 0),
  missing: metas.reduce((a, m) => a + m.missing.length, 0), errors: metas.flatMap(m => m.errors).slice(0, 30), trades: trades.length, tradeableTrades: trades.filter(tradeable).length,
  exch: Object.fromEntries(['NSE', 'NSE-SME', 'BSE'].map(e => [e, new Set(trades.filter(t => t.ex === e).map(t => t.sym)).size])) };
writeFileSync(join(outDir, 'results.json'), JSON.stringify({ at: new Date().toISOString(), cover, rows }, null, 1));

const f = v => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}`);
let md = `# Full-market back-test (NSE + BSE)\n\nStocks listed: ${cover.listed} · with 14+ months of prices: ${cover.stocks} (too short: ${cover.short}, no data: ${cover.missing})\n`;
md += `Stocks with trades: NSE ${cover.exch.NSE}, NSE SME ${cover.exch['NSE-SME']}, BSE-only ${cover.exch.BSE} · trades ${cover.trades} (tradeable ${cover.tradeableTrades})\n\n`;
md += `Tradeable = price ₹20+, at least ₹1 cr traded a day (20-day average) at the signal, stop 0.5–15% from entry. R = profit in units of the risk taken, after 0.25% costs.\n`;
md += `Train = FY 2017-18 to 2022-23; Test = FY 2023-24 to date (never used to pick rules).\n\n`;
md += `| Strategy | Trades | Win | Avg R | Train | Test | +ve FYs | Large | Mid | Small | Thin | 5-open: R, deepest drop, +ve yrs | Tier |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n`;
for (const r of rows) {
  const L = Object.values(r.liq).map(x => x ? `${f(x.avg)} (${x.n})` : '—');
  md += `| ${r.name}${r.side === 'short' ? ' (short)' : ''} | ${r.tradeable?.n ?? 0} | ${r.tradeable ? Math.round(r.tradeable.win * 100) + '%' : '—'} | ${f(r.tradeable?.avg)} | ${f(r.train?.avg)} | ${f(r.test?.avg)} | ${r.posFY}/${r.nFY} | ${L.join(' | ')} | ${r.port5.total}R, ${r.port5.dd}R, ${r.port5.posYears}/${r.port5.years} | ${r.tier} |\n`;
}
writeFileSync(join(outDir, 'RESULTS.md'), md);
console.log(md);

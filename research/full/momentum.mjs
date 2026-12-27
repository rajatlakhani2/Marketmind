// Momentum rotation on every NSE and BSE share with ~10 years of prices (the Full-market back-test's price data).
// Each month: rank eligible shares by momentum, hold the top N equally, rebalance next day at the open.
//   eligible : price ₹20+, ₹5 cr+ traded a day (20-day average), 1 year of history, no >40% overnight jump in the
//              last year (an unadjusted split or bonus would fake the score)
//   scores   : 'nse'  = NSE Momentum-index style: average z-score of 6- and 12-month returns, each divided by
//              1-year volatility of daily returns
//              '12-1' = 12-month return skipping the latest month (the classic academic version)
//              '6m'   = 6-month return
//   holding  : a current holding is kept while it still ranks in the top 2×N (fewer trades); costs 0.25% each way
//   filter   : 'regime' variants hold cash while NIFTY 50 is below its 200-day average at the rebalance
// Benchmarks: NIFTY 50 (price index, no dividends) and all eligible shares equally weighted.
// Usage: node momentum.mjs <dir with data-*.json.gz> <nifty.json [[date, close]]> [out-dir]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const [dataDir, niftyFile, outDir = '.'] = process.argv.slice(2);
const istDate = s => new Date(s * 1000 + 19800e3).toISOString().slice(0, 10);
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };

const nifty = JSON.parse(readFileSync(niftyFile, 'utf8'));          // [[date, close]]
const days = nifty.map(x => x[0]), N = days.length, dayIdx = new Map(days.map((d, i) => [d, i]));
const nClose = nifty.map(x => x[1]);

// ---------- prices on the NIFTY calendar ----------
const stocks = [];
for (const f of readdirSync(dataDir).filter(f => /^data-\d+\.json\.gz$/.test(f)).sort()) {
  const { stocks: st } = JSON.parse(gunzipSync(readFileSync(join(dataDir, f))));
  for (const [y, s] of Object.entries(st)) {
    const o = new Float64Array(N).fill(NaN), c = new Float64Array(N).fill(NaN), val = new Float64Array(N).fill(NaN);
    s.t.forEach((t, k) => { const i = dayIdx.get(istDate(t)); if (i != null) { o[i] = s.o[k]; c[i] = s.c[k]; val[i] = s.c[k] * (s.v[k] || 0); } });
    stocks.push({ y, sym: s.sym, ex: s.ex, o, c, val });
  }
}
console.log('shares', stocks.length, 'days', N, days[0], '→', days[N - 1]);

// carry the last close forward over days a share didn't trade (for valuation only)
for (const s of stocks) { let last = NaN; for (let i = 0; i < N; i++) { if (isFinite(s.c[i])) last = s.c[i]; else s.c[i] = last; } }

function features(s, i) {
  if (i < 260 || !isFinite(s.c[i]) || s.c[i] < 20) return null;
  let v = 0, k = 0; for (let j = i - 19; j <= i; j++) if (isFinite(s.val[j])) { v += s.val[j]; k++; }
  if (k < 15 || v / k < 5e7) return null;                         // ₹5 cr a day
  const c0 = s.c[i - 252], c6 = s.c[i - 126], c1 = s.c[i - 21];
  if (!(c0 > 0 && c6 > 0 && c1 > 0)) return null;
  let hi = 0; for (let j = i - 251; j <= i; j++) if (s.c[j] > hi) hi = s.c[j];
  let sum = 0, sq = 0, n = 0;
  for (let j = i - 251; j <= i; j++) { const a = s.c[j - 1], b = s.c[j]; if (!(a > 0 && b > 0)) continue; const r = b / a - 1; if (Math.abs(r) > 0.4) return null; sum += r; sq += r * r; n++; }
  if (n < 200) return null;
  const vol = Math.sqrt(Math.max(1e-12, sq / n - (sum / n) ** 2)) * Math.sqrt(252);
  return { r12: s.c[i] / c0 - 1, r6: s.c[i] / c6 - 1, r121: c1 / c0 - 1, vol, near: s.c[i] / hi };
}
const zs = arr => { const m = arr.reduce((a, b) => a + b, 0) / arr.length, sd = Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length) || 1; return arr.map(x => (x - m) / sd); };

// month-end rebalance days: last trading day of each month
const rebal = []; for (let i = 260; i < N - 1; i++) if (days[i].slice(0, 7) !== days[i + 1].slice(0, 7)) rebal.push(i);
const n200 = i => { if (i < 199) return null; let s = 0; for (let j = i - 199; j <= i; j++) s += nClose[j]; return nClose[i] > s / 200; };

function run({ score, top, regime, buffer = true }) {
  const COST = 0.0025;
  let cash = 1, hold = new Map();       // y -> shares count (value units)
  const equity = new Float64Array(N).fill(NaN);
  let ri = 0, turnover = 0, rebalances = 0, cashMonths = 0;
  const start = rebal[0];
  for (let i = start; i < N; i++) {
    // value at today's close
    let val = cash; for (const [k, q] of hold) { const s = STOCK.get(k); val += q * (isFinite(s.c[i]) ? s.c[i] : 0); }
    equity[i] = val;
    if (ri < rebal.length && rebal[ri] === i && i + 1 < N) {
      ri++;
      // rank at today's close, trade at tomorrow's open
      const f = []; for (const s of stocks) { const x = features(s, i); if (x) f.push({ s, ...x }); }
      let target = [];
      const off = regime && n200(i) === false;
      if (off) cashMonths++;
      if (!off && f.length > top * 3) {
        let sc;
        if (score === 'nse') { const a = zs(f.map(x => x.r6 / x.vol)), b = zs(f.map(x => x.r12 / x.vol)); sc = f.map((x, k) => (a[k] + b[k]) / 2); }
        else if (score === '12-1') sc = f.map(x => x.r121);
        else if (score === 'lowvol') sc = f.map(x => -x.vol);                                   // calmest shares
        else if (score === 'near52') sc = f.map(x => x.near);                                   // closest to 52-week high
        else if (score === 'calmmom') { const med = [...f.map(x => x.vol)].sort((p, q) => p - q)[f.length >> 1];   // momentum among the calmer half
          const a = zs(f.map(x => x.r6 / x.vol)), b = zs(f.map(x => x.r12 / x.vol)); sc = f.map((x, k) => x.vol <= med ? (a[k] + b[k]) / 2 : -1e9); }
        else sc = f.map(x => x.r6);
        const ranked = f.map((x, k) => ({ y: x.s.y, sc: sc[k] })).sort((p, q) => q.sc - p.sc);
        const rank = new Map(ranked.map((x, k) => [x.y, k]));
        const keep = buffer ? [...hold.keys()].filter(y => (rank.get(y) ?? 1e9) < 2 * top) : [];
        target = [...keep]; for (const x of ranked) { if (target.length >= top) break; if (!target.includes(x.y)) target.push(x.y); }
      }
      // trade at next open: sell what is not in target, then rebalance to equal weight
      const j = i + 1; let v = cash;
      for (const [k, q] of hold) { const s = STOCK.get(k); const px = isFinite(s.o[j]) ? s.o[j] : s.c[i]; v += q * px; }
      const newHold = new Map(); const w = target.length ? v / target.length : 0; let traded = 0;
      for (const k of target) { const s = STOCK.get(k); const px = isFinite(s.o[j]) ? s.o[j] : s.c[i]; if (!(px > 0)) continue; const oldV = (hold.get(k) || 0) * px; traded += Math.abs(w - oldV); newHold.set(k, w / px); }
      for (const [k, q] of hold) if (!newHold.has(k)) { const s = STOCK.get(k); const px = isFinite(s.o[j]) ? s.o[j] : s.c[i]; traded += q * px; }
      const cost = traded * COST; turnover += traded / v; rebalances++;
      hold = newHold; cash = target.length ? -cost : v - cost;
      // scale holdings down by the cost so total value = v - cost
      if (target.length) { cash = 0; const f2 = (v - cost) / v; for (const [k, q] of hold) hold.set(k, q * f2); }
    }
  }
  return { equity, turnoverYear: turnover / (rebalances / 12), cashMonths, rebalances };
}
const STOCK = new Map(stocks.map(s => [s.y, s]));

function stats(eq, from = 0, to = N - 1) {
  let a = from; while (a < to && !isFinite(eq[a])) a++;
  const yrs = (to - a) / 252, cagr = Math.pow(eq[to] / eq[a], 1 / yrs) - 1;
  let peak = 0, dd = 0; for (let i = a; i <= to; i++) { peak = Math.max(peak, eq[i]); dd = Math.max(dd, 1 - eq[i] / peak); }
  const rets = []; for (let i = a + 1; i <= to; i++) rets.push(eq[i] / eq[i - 1] - 1);
  const m = rets.reduce((x, y) => x + y, 0) / rets.length, sd = Math.sqrt(rets.reduce((x, y) => x + (y - m) ** 2, 0) / rets.length);
  return { cagr: +(cagr * 100).toFixed(1), maxDD: +(dd * 100).toFixed(1), sharpe: +((m / sd) * Math.sqrt(252)).toFixed(2) };
}
function byFY(eq) {
  const out = {}; let prevEnd = null;
  for (let i = 0; i < N; i++) { if (!isFinite(eq[i])) continue; const fy = fyOf(days[i]); if (!out[fy]) out[fy] = { start: prevEnd ?? eq[i] }; out[fy].end = eq[i]; prevEnd = eq[i]; }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, +((v.end / v.start - 1) * 100).toFixed(1)]));
}

// benchmarks
const start = rebal[0];
const niftyEq = new Float64Array(N).fill(NaN); for (let i = start; i < N; i++) niftyEq[i] = nClose[i] / nClose[start];
const ewEq = (() => {   // all eligible shares, equal weight, monthly
  const eq = new Float64Array(N).fill(NaN); let val = 1, w = null; let ri = 0;
  for (let i = start; i < N; i++) {
    if (w) { let r = 0, n = 0; for (const s of w) { const a = s.c[i - 1], b = s.c[i]; if (a > 0 && b > 0) { r += b / a - 1; n++; } } if (n) val *= 1 + r / n; }
    eq[i] = val;
    if (ri < rebal.length && rebal[ri] === i) { ri++; w = stocks.filter(s => features(s, i)); }
  }
  return eq;
})();

const TEST_FROM = days.findIndex(d => d >= '2023-04-01');
const variants = [
  { name: 'NSE-style score, top 20', score: 'nse', top: 20 }, { name: 'NSE-style score, top 30', score: 'nse', top: 30 },
  { name: '12-1 month return, top 20', score: '12-1', top: 20 }, { name: '6-month return, top 20', score: '6m', top: 20 },
  { name: 'NSE-style, top 20, cash when NIFTY < 200-day', score: 'nse', top: 20, regime: true },
  { name: 'NSE-style, top 30, cash when NIFTY < 200-day', score: 'nse', top: 30, regime: true },
  { name: 'Low volatility, calmest 30', score: 'lowvol', top: 30 },
  { name: 'Closest to 52-week high, top 30', score: 'near52', top: 30 },
  { name: 'Momentum among the calmer half, top 30', score: 'calmmom', top: 30 },
];
const results = [];
for (const v of variants) {
  const r = run(v);
  results.push({ ...v, all: stats(r.equity, start, N - 1), train: stats(r.equity, start, TEST_FROM), test: stats(r.equity, TEST_FROM, N - 1), fy: byFY(r.equity), turnoverYear: +r.turnoverYear.toFixed(1), cashMonths: r.cashMonths, months: r.rebalances });
  console.log(v.name, JSON.stringify(results.at(-1).all), 'train', JSON.stringify(results.at(-1).train), 'test', JSON.stringify(results.at(-1).test));
}
const bench = [['NIFTY 50 (price index)', niftyEq], ['All eligible shares, equal weight', ewEq]].map(([name, eq]) => ({ name, all: stats(eq, start, N - 1), train: stats(eq, start, TEST_FROM), test: stats(eq, TEST_FROM, N - 1), fy: byFY(eq) }));
bench.forEach(b => console.log(b.name, JSON.stringify(b.all), 'train', JSON.stringify(b.train), 'test', JSON.stringify(b.test)));
writeFileSync(join(outDir, 'momentum.json'), JSON.stringify({ at: new Date().toISOString(), from: days[start], to: days[N - 1], testFrom: days[TEST_FROM], results, bench }, null, 1));

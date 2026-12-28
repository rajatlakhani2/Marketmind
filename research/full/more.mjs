// Two more strategy tests on the full-market price data (owner's request, 28 Dec 2026):
//
// A. "Results-surprise drift" (post-earnings-announcement drift). Ten years of exact results dates for every company
//    are not freely available, so the event used is the one results produce: a NEWS GAP — the share opens 4%+ above
//    (or below) the previous close on 3×+ its usual traded value. Most such days in Indian shares are results days.
//    Entry: next day's open. Exit: open 20 / 40 / 60 trading days later. Measured as the share's return minus NIFTY's
//    over the same days, after 0.25% cost each way. Variants: gap held into the close (close in the top half of the
//    day's range) or faded; gap-downs (for "avoid / sell" use).
//
// B. Pair trading (F&O style: long one share, short a similar one with futures). Every 6 months, among the 150 most
//    traded NSE shares (≈ the F&O list), the 20 pairs whose daily returns moved most alike over the past year are
//    chosen (a share in at most 2 pairs). Spread = ln(A) − β·ln(B). Open when the spread is 2 standard deviations from
//    its 60-day average, close when it comes back to the average, after 30 days, or at 4 standard deviations (stop).
//    Trades at the signal day's close, 0.1% cost per leg each way (futures). Capital split into 20 equal slots.
//
// Usage: node more.mjs <dir with data-*.json.gz> <nifty.json [[date, close]]> [out-dir]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const [dataDir, niftyFile, outDir = '.'] = process.argv.slice(2);
const istDate = s => new Date(s * 1000 + 19800e3).toISOString().slice(0, 10);
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
const TEST_FROM_DATE = '2023-04-01';

const nifty = JSON.parse(readFileSync(niftyFile, 'utf8'));
const days = nifty.map(x => x[0]), N = days.length, dayIdx = new Map(days.map((d, i) => [d, i])), nC = nifty.map(x => x[1]);
const TEST_FROM = days.findIndex(d => d >= TEST_FROM_DATE);

const stocks = [];
for (const f of readdirSync(dataDir).filter(f => /^data-\d+\.json\.gz$/.test(f)).sort()) {
  const { stocks: st } = JSON.parse(gunzipSync(readFileSync(join(dataDir, f))));
  for (const [y, s] of Object.entries(st)) {
    const o = new Float64Array(N).fill(NaN), h = new Float64Array(N).fill(NaN), l = new Float64Array(N).fill(NaN), c = new Float64Array(N).fill(NaN), val = new Float64Array(N).fill(NaN);
    s.t.forEach((t, k) => { const i = dayIdx.get(istDate(t)); if (i != null) { o[i] = s.o[k]; h[i] = s.h[k]; l[i] = s.l[k]; c[i] = s.c[k]; val[i] = s.c[k] * (s.v[k] || 0); } });
    stocks.push({ y, sym: s.sym, ex: s.ex, o, h, l, c, val });
  }
}
console.log('shares', stocks.length, 'days', N, days[0], '→', days[N - 1]);
const prevClose = (s, i) => { for (let j = i - 1; j >= 0 && j >= i - 5; j--) if (s.c[j] > 0) return s.c[j]; return NaN; };
const nextOpen = (s, i) => { for (let j = i; j < N && j <= i + 5; j++) if (s.o[j] > 0) return [j, s.o[j]]; return null; };

// ===================== A. news-gap drift =====================
const HOLDS = [20, 40, 60], COST = 0.0025;
const events = [];
for (const s of stocks) {
  for (let i = 60; i < N - 2; i++) {
    const o = s.o[i], pc = prevClose(s, i);
    if (!(o > 0 && pc > 0) || pc < 20) continue;
    const gap = o / pc - 1;
    if (Math.abs(gap) < 0.04 || Math.abs(gap) > 0.35) continue;           // >35%: probably an unadjusted split/bonus
    let v = 0, k = 0; for (let j = i - 50; j < i; j++) if (isFinite(s.val[j])) { v += s.val[j]; k++; }
    if (k < 40) continue; const avg = v / k;
    if (!(s.val[i] >= 3 * avg) || avg < 1e7) continue;                    // 3× usual value, usual ₹1 cr+ a day
    const rng = s.h[i] - s.l[i], held = rng > 0 ? (s.c[i] - s.l[i]) / rng >= 0.5 : true;
    const e = nextOpen(s, i + 1); if (!e) continue;
    const [ei, ep] = e, out = {};
    let bad = false;
    for (const H of HOLDS) {
      const x = nextOpen(s, ei + H); if (!x || x[0] >= N) { out[H] = null; continue; }
      // skip windows with a >40% day (unadjusted corporate action)
      for (let j = ei + 1; j <= x[0]; j++) if (s.c[j] > 0 && s.c[j - 1] > 0 && Math.abs(s.c[j] / s.c[j - 1] - 1) > 0.4) bad = true;
      const nr = nC[x[0] - 1] / nC[ei - 1] - 1;   // NIFTY over about the same days (close before entry → close before exit)
      out[H] = (x[1] / ep - 1) - nr - 2 * COST;
    }
    if (bad) continue;
    events.push({ d: days[i], up: gap > 0, held, size: avg >= 5e8 ? 'L' : avg >= 5e7 ? 'M' : 'S', gap, x: out, test: i >= TEST_FROM });
    i += 5;   // one event per week at most per share
  }
}
console.log('news-gap events', events.length);
function stats(list, H) {
  const r = list.map(e => e.x[H]).filter(v => v != null && isFinite(v)).sort((a, b) => a - b);
  if (!r.length) return null;
  const n = r.length, mean = r.reduce((a, b) => a + b, 0) / n;
  return { n, avg: +(mean * 100).toFixed(2), median: +(r[n >> 1] * 100).toFixed(2), win: +(100 * r.filter(v => v > 0).length / n).toFixed(1) };
}
const groups = {
  'Gap-up, all': e => e.up, 'Gap-up, held into the close': e => e.up && e.held, 'Gap-up, faded (closed in the bottom half)': e => e.up && !e.held,
  'Gap-down, all': e => !e.up, 'Gap-down, closed weak': e => !e.up && !e.held,
};
const drift = {};
for (const [name, fn] of Object.entries(groups)) {
  const L = events.filter(fn), g = { all: {}, earlier: {}, recent: {}, size: {}, fy: {} };
  for (const H of HOLDS) {
    g.all[H] = stats(L, H); g.earlier[H] = stats(L.filter(e => !e.test), H); g.recent[H] = stats(L.filter(e => e.test), H);
    g.size[H] = Object.fromEntries(['L', 'M', 'S'].map(z => [z, stats(L.filter(e => e.size === z), H)]));
  }
  const fys = [...new Set(L.map(e => fyOf(e.d)))].sort();
  g.fy = Object.fromEntries(fys.map(f => [f, stats(L.filter(e => fyOf(e.d) === f), 40)]));
  drift[name] = g;
  console.log(name.padEnd(44), HOLDS.map(H => `${H}d ${g.all[H]?.avg}% (earlier ${g.earlier[H]?.avg} / recent ${g.recent[H]?.avg}) n=${g.all[H]?.n}`).join(' | '));
}

// ===================== B. pair trading =====================
const nse = stocks.filter(s => s.ex === 'NSE');
const PAIRS = 20, Z_IN = 2, Z_OUT = 0, Z_STOP = 4, MAX_DAYS = 30, LEG_COST = 0.001, LOOK = 60;
const forms = []; for (let i = 300; i < N - 1; i++) if (days[i].slice(0, 7) !== days[i + 1].slice(0, 7) && ['06', '12'].includes(days[i].slice(5, 7))) forms.push(i);
const lnp = (s, i) => { for (let j = i; j >= 0 && j >= i - 5; j--) if (s.c[j] > 0) return Math.log(s.c[j]); return NaN; };
let equity = 1, curve = [], trades = [];
const daily = new Float64Array(N).fill(0);
for (let fI = 0; fI < forms.length; fI++) {
  const f = forms[fI], end = fI + 1 < forms.length ? forms[fI + 1] : N - 1;
  // the 150 most traded shares over the past year, with clean prices
  const cand = [];
  for (const s of nse) {
    let v = 0, k = 0, ok = true;
    for (let j = f - 251; j <= f; j++) { if (isFinite(s.val[j])) { v += s.val[j]; k++; } if (s.c[j] > 0 && s.c[j - 1] > 0 && Math.abs(s.c[j] / s.c[j - 1] - 1) > 0.25) ok = false; }
    if (ok && k > 230 && s.c[f] > 20) cand.push({ s, v: v / k });
  }
  cand.sort((a, b) => b.v - a.v); const U = cand.slice(0, 150).map(x => x.s);
  const R = U.map(s => { const r = []; for (let j = f - 250; j <= f; j++) r.push(lnp(s, j) - lnp(s, j - 1)); return r; });
  const norm = R.map(r => { const m = r.reduce((a, b) => a + (isFinite(b) ? b : 0), 0) / r.length; const z = r.map(x => isFinite(x) ? x - m : 0); const sd = Math.sqrt(z.reduce((a, b) => a + b * b, 0)) || 1; return z.map(x => x / sd); });
  const pairs = [];
  for (let a = 0; a < U.length; a++) for (let b = a + 1; b < U.length; b++) { let c = 0; for (let k = 0; k < norm[a].length; k++) c += norm[a][k] * norm[b][k]; pairs.push([c, a, b]); }
  pairs.sort((p, q) => q[0] - p[0]);
  const used = new Map(), chosen = [];
  for (const [c, a, b] of pairs) { if (chosen.length >= PAIRS) break; if ((used.get(a) || 0) >= 2 || (used.get(b) || 0) >= 2) continue; used.set(a, (used.get(a) || 0) + 1); used.set(b, (used.get(b) || 0) + 1); chosen.push({ A: U[a], B: U[b], corr: c }); }
  // hedge ratio from the formation year
  for (const p of chosen) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
    for (let j = f - 251; j <= f; j++) { const x = lnp(p.B, j), y = lnp(p.A, j); if (!isFinite(x) || !isFinite(y)) continue; sx += x; sy += y; sxx += x * x; sxy += x * y; n++; }
    p.beta = (n * sxy - sx * sy) / (n * sxx - sx * sx); if (!(p.beta > 0.2 && p.beta < 5)) p.beta = 1;
    p.pos = 0;
  }
  const spread = (p, j) => lnp(p.A, j) - p.beta * lnp(p.B, j);
  for (let i = f + 1; i <= end; i++) {
    for (const p of chosen) {
      // mark open positions close-to-close (legs: A and B, each half of the slot)
      if (p.pos && i > p.entry) {
        const rA = p.A.c[i] / p.A.c[i - 1] - 1, rB = p.B.c[i] / p.B.c[i - 1] - 1;
        if (isFinite(rA) && isFinite(rB)) { const r = p.pos * 0.5 * (rA - rB); daily[i] += r / PAIRS; p.pnl += r; }
      }
      // signal at close i, act at close i (approximates next open; costs cover the gap)
      const xs = []; for (let j = i - LOOK + 1; j <= i; j++) xs.push(spread(p, j));
      if (xs.some(x => !isFinite(x))) continue;
      const m = xs.reduce((a, b) => a + b, 0) / LOOK, sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / LOOK) || 1, z = (xs[LOOK - 1] - m) / sd;
      if (p.pos) {
        const age = i - p.entry, done = (p.pos > 0 ? z >= Z_OUT : z <= Z_OUT) || Math.abs(z) >= Z_STOP || age >= MAX_DAYS || i === end;
        if (done) { daily[i] -= LEG_COST / PAIRS; p.pnl -= LEG_COST; trades.push({ d: days[i], a: p.A.sym, b: p.B.sym, days: age, ret: +(p.pnl * 100).toFixed(2), why: Math.abs(z) >= Z_STOP ? 'stop' : age >= MAX_DAYS ? 'time' : i === end ? 'period end' : 'back to average', test: i >= TEST_FROM }); p.pos = 0; }
      } else if (i < end && Math.abs(z) >= Z_IN && Math.abs(z) < Z_STOP) {
        p.pos = z > 0 ? -1 : 1; p.entry = i; p.pnl = -LEG_COST; daily[i] -= LEG_COST / PAIRS;   // short A / long B when A is rich
      }
    }
  }
}
function curveStats(from, to) {
  let v = 1, peak = 1, dd = 0, sum = 0, sq = 0, n = 0;
  for (let i = from; i <= to; i++) { v *= 1 + daily[i]; peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); sum += daily[i]; sq += daily[i] ** 2; n++; }
  const yrs = n / 252, cagr = Math.pow(v, 1 / yrs) - 1, sd = Math.sqrt(sq / n - (sum / n) ** 2) * Math.sqrt(252);
  return { cagr: +(cagr * 100).toFixed(1), maxDD: +(-dd * 100).toFixed(1), sharpe: +((sum / n * 252) / (sd || 1)).toFixed(2) };
}
const p0 = forms[0] + 1;
const nStats = (from, to) => { const yrs = (to - from + 1) / 252; let peak = 0, dd = 0; for (let i = from; i <= to; i++) { peak = Math.max(peak, nC[i]); dd = Math.min(dd, nC[i] / peak - 1); } return { cagr: +((Math.pow(nC[to] / nC[from], 1 / yrs) - 1) * 100).toFixed(1), maxDD: +(-dd * 100).toFixed(1) }; };
const fyRet = {}; { let v = 1, cur = null; for (let i = p0; i < N; i++) { const f = fyOf(days[i]); if (f !== cur) { if (cur) fyRet[cur] = +((v - 1) * 100).toFixed(1); cur = f; v = 1; } v *= 1 + daily[i]; } fyRet[cur] = +((v - 1) * 100).toFixed(1); }
const tStats = L => { const r = L.map(t => t.ret); return r.length ? { n: r.length, avg: +(r.reduce((a, b) => a + b, 0) / r.length).toFixed(2), win: +(100 * r.filter(x => x > 0).length / r.length).toFixed(1), stops: L.filter(t => t.why === 'stop').length, days: +(L.reduce((a, t) => a + t.days, 0) / L.length).toFixed(1) } : null; };
const pairsOut = {
  rules: { PAIRS, Z_IN, Z_OUT, Z_STOP, MAX_DAYS, LEG_COST, LOOK, universe: '150 most traded NSE shares, re-chosen every 6 months' },
  from: days[p0], all: curveStats(p0, N - 1), earlier: curveStats(p0, TEST_FROM - 1), recent: curveStats(TEST_FROM, N - 1),
  nifty: { all: nStats(p0, N - 1), earlier: nStats(p0, TEST_FROM - 1), recent: nStats(TEST_FROM, N - 1) },
  trades: { all: tStats(trades), earlier: tStats(trades.filter(t => !t.test)), recent: tStats(trades.filter(t => t.test)) }, fy: fyRet,
  sample: trades.slice(-15),
};
console.log('pairs', JSON.stringify({ all: pairsOut.all, earlier: pairsOut.earlier, recent: pairsOut.recent, trades: pairsOut.trades.all }));
writeFileSync(join(outDir, 'more.json'), JSON.stringify({ at: new Date().toISOString(), from: days[0], to: days[N - 1], testFrom: TEST_FROM_DATE, drift, pairs: pairsOut }, null, 1));

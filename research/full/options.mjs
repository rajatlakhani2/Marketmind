// NIFTY option-selling test on NSE's own daily F&O files, 2016 → today (owner's request, 28 Dec 2026).
// Strategies (monthly cycle: enter at the close of the first trading day after a monthly expiry, on the NEXT monthly
// expiry, about 4–5 weeks away; hold to expiry, settled at the NIFTY close):
//   strangle k%  : sell the call k% above and the put k% below NIFTY (nearest listed strikes), k = 3, 5, 7
//   + stop       : buy back both legs at a day's close if together they cost 2× the premium received
//   iron condor  : the 5% strangle plus bought wings 3% further out (loss capped at the wing width)
//   straddle     : sell the at-the-money call and put; with and without a 1.5× stop
// Prices: each day's closing price (settlement price if it didn't trade). Costs: 1 NIFTY point per leg each way
// (charges + slippage). Capital: 20% of NIFTY's value for unhedged positions (≈ margin with a cushion), the wing
// width for the condor. Results in NIFTY points per lot-unit and as % of capital.
// Usage: node options.mjs <nifty.json [[date, close]]> <cache dir> [out-dir]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const [niftyFile, cacheDir, outDir = '.'] = process.argv.slice(2);
mkdirSync(cacheDir, { recursive: true });
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
const isoOf = s => { const d = new Date(s.trim() + ' UTC'); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const nifty = JSON.parse(readFileSync(niftyFile, 'utf8')).filter(x => x[0] >= '2016-01-01');
const days = nifty.map(x => x[0]), spotMap = new Map(nifty);
// NIFTY close on a date, or the last close before it (Yahoo misses the odd day)
const spot = { get: d => { if (spotMap.has(d)) return spotMap.get(d); let best = null; for (const [x, v] of nifty) { if (x > d) break; best = v; } return best; } };

// ---------- download NIFTY option prices, one NSE file per day ----------
const CACHE = join(cacheDir, 'nifty-options.json.gz');
const store = existsSync(CACHE) ? JSON.parse(gunzipSync(readFileSync(CACHE))) : {};   // date → { expiry: { strike: [ceClose, peClose] } }
async function getDay(d) {
  const [y, m, dd] = d.split('-');
  const urls = d >= '2024-07-08'
    ? [`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${y}${m}${dd}_F_0000.csv.zip`]
    : [`https://nsearchives.nseindia.com/content/historical/DERIVATIVES/${y}/${MON[+m - 1]}/fo${dd}${MON[+m - 1]}${y}bhav.csv.zip`];
  for (const url of urls) for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://www.nseindia.com/' } });
      if (r.status === 404) break;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const zip = join(cacheDir, `tmp-${d}.zip`); writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
      const csv = execFileSync('unzip', ['-p', zip], { maxBuffer: 512e6 }).toString(); execFileSync('rm', ['-f', zip]);
      return parse(csv, d);
    } catch (e) { await sleep(2000 * (t + 1)); }
  }
  return null;
}
function parse(csv, d) {
  const lines = csv.split(/\r?\n/), h = lines[0].split(',').map(x => x.trim()), col = n => h.indexOf(n);
  const S = spot.get(d), out = {};
  const NEW = col('TckrSymb') >= 0;
  const iT = NEW ? col('FinInstrmTp') : col('INSTRUMENT'), iS = NEW ? col('TckrSymb') : col('SYMBOL'), iE = NEW ? col('XpryDt') : col('EXPIRY_DT');
  const iK = NEW ? col('StrkPric') : col('STRIKE_PR'), iO = NEW ? col('OptnTp') : col('OPTION_TYP'), iC = NEW ? col('ClsPric') : col('CLOSE'), iP = NEW ? col('SttlmPric') : col('SETTLE_PR');
  const iV = NEW ? col('TtlTradgVol') : col('CONTRACTS');
  for (const l of lines.slice(1)) {
    if (!l) continue; const p = l.split(',');
    if (p[iS] !== 'NIFTY' || !(NEW ? p[iT] === 'IDO' : p[iT] === 'OPTIDX')) continue;
    const k = +p[iK]; if (!(Math.abs(k / S - 1) <= 0.16)) continue;
    const e = NEW ? p[iE].trim() : isoOf(p[iE]); if (!e || e < d) continue;
    const gap = (Date.parse(e) - Date.parse(d)) / 864e5; if (gap > 75) continue;
    const traded = +p[iV] > 0, px = traded && +p[iC] > 0 ? +p[iC] : +p[iP];
    const oe = out[e] || (out[e] = {}), ok = oe[k] || (oe[k] = [null, null]);
    ok[p[iO].trim() === 'CE' ? 0 : 1] = +px.toFixed(2);
  }
  return out;
}
const want = days.filter(d => !store[d]);
console.log('option files needed', want.length, 'of', days.length);
let got = 0;
for (let i = 0; i < want.length; i += 6) {
  const part = want.slice(i, i + 6), res = await Promise.all(part.map(getDay));
  part.forEach((d, k) => { if (res[k] && Object.keys(res[k]).length) { store[d] = res[k]; got++; } });
  if (i % 300 === 0) { console.log('  ', part[0], 'files so far', got); writeFileSync(CACHE, gzipSync(JSON.stringify(store))); }
}
writeFileSync(CACHE, gzipSync(JSON.stringify(store)));
const have = days.filter(d => store[d]);
console.log('days with option prices', have.length, have[0], '→', have.at(-1));

// ---------- monthly expiries ----------
const allExp = new Set(); for (const d of have) for (const e of Object.keys(store[d])) allExp.add(e);
const byMonth = new Map(); for (const e of [...allExp].sort()) byMonth.set(e.slice(0, 7), e);   // last expiry of each month
const monthly = [...byMonth.values()].filter(e => e <= have.at(-1)).sort();
const after = d => have.find(x => x > d);
const price = (d, e, k, side) => { const x = store[d] && store[d][e] && store[d][e][k]; return x ? x[side] : null; };
const strikes = (d, e) => Object.keys((store[d] && store[d][e]) || {}).map(Number).sort((a, b) => a - b);
const nearest = (list, x) => list.reduce((b, k) => Math.abs(k - x) < Math.abs(b - x) ? k : b, list[0]);
const COST = 1;

function cycle(entry, exp, legs, stopX, capital) {
  // legs: [{side 0 call / 1 put, k, q: −1 sold, +1 bought}]
  let credit = 0; for (const L of legs) { const p = price(entry, exp, L.k, L.side); if (!(p > 0)) return null; L.p = p; credit += -L.q * p; }
  const sold = legs.filter(L => L.q < 0).reduce((a, L) => a + L.p, 0);
  let pnl = null, exitDay = exp, why = 'expiry';
  if (stopX) for (const d of have) {
    if (d <= entry || d >= exp) continue;
    let cost = 0, ok = true; for (const L of legs.filter(L => L.q < 0)) { const p = price(d, exp, L.k, L.side); if (p == null) { ok = false; break; } cost += p; }
    if (ok && cost >= stopX * sold) {
      let v = 0; for (const L of legs) { const p = price(d, exp, L.k, L.side) ?? 0; v += -L.q * p; }   // cost to close
      pnl = credit - v - legs.length * COST * 2; exitDay = d; why = 'stop'; break;
    }
  }
  if (pnl == null) {
    const S = spot.get(exp); let v = 0;
    for (const L of legs) { const intr = L.side === 0 ? Math.max(0, S - L.k) : Math.max(0, L.k - S); v += -L.q * intr; }
    pnl = credit - v - legs.length * COST - legs.filter(L => (L.side === 0 ? spot.get(exp) - L.k : L.k - spot.get(exp)) > 0).length * COST;
  }
  return { entry, exp, exitDay, why, credit: +credit.toFixed(1), pnl: +pnl.toFixed(1), cap: capital, ret: pnl / capital };
}
function run(make) {
  const out = [];
  for (let m = 0; m + 1 < monthly.length; m++) {
    const entry = after(monthly[m]), exp = monthly[m + 1]; if (!entry || entry >= exp) continue;
    const S = spot.get(entry), ks = strikes(entry, exp); if (ks.length < 10) continue;
    const r = make(S, ks, entry, exp); if (r) out.push(r);
  }
  return out;
}
const strangle = (k, stop) => (S, ks, entry, exp) => cycle(entry, exp, [{ side: 0, k: nearest(ks, S * (1 + k)), q: -1 }, { side: 1, k: nearest(ks, S * (1 - k)), q: -1 }], stop, 0.2 * S);
const condor = (k, w) => (S, ks, entry, exp) => { const c = nearest(ks, S * (1 + k)), p = nearest(ks, S * (1 - k)), cw = nearest(ks, S * (1 + k + w)), pw = nearest(ks, S * (1 - k - w)); if (cw <= c || pw >= p) return null; return cycle(entry, exp, [{ side: 0, k: c, q: -1 }, { side: 1, k: p, q: -1 }, { side: 0, k: cw, q: 1 }, { side: 1, k: pw, q: 1 }], null, Math.max(cw - c, p - pw)); };
const straddle = stop => (S, ks, entry, exp) => { const a = nearest(ks, S); return cycle(entry, exp, [{ side: 0, k: a, q: -1 }, { side: 1, k: a, q: -1 }], stop, 0.2 * S); };

function summary(name, L) {
  const ser = (list) => {
    if (!list.length) return null;
    let v = 1, pk = 1, dd = 0; for (const t of list) { v *= 1 + t.ret; pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); }
    const yrs = (Date.parse(list.at(-1).exp) - Date.parse(list[0].entry)) / 365.25 / 864e5;
    const worst = list.reduce((a, t) => t.ret < a.ret ? t : a, list[0]);
    return { months: list.length, win: +(100 * list.filter(t => t.pnl > 0).length / list.length).toFixed(0), avgPts: +(list.reduce((a, t) => a + t.pnl, 0) / list.length).toFixed(1),
      avgCreditPts: +(list.reduce((a, t) => a + t.credit, 0) / list.length).toFixed(1), cagr: +((Math.pow(v, 1 / yrs) - 1) * 100).toFixed(1), maxDD: +(-dd * 100).toFixed(1),
      worstMonth: { exp: worst.exp, pts: worst.pnl, pctCap: +(worst.ret * 100).toFixed(1) }, stops: list.filter(t => t.why === 'stop').length };
  };
  const fy = {}; for (const t of L) (fy[fyOf(t.exp)] ||= []).push(t);
  return { name, all: ser(L), earlier: ser(L.filter(t => t.exp < '2023-04-01')), recent: ser(L.filter(t => t.exp >= '2023-04-01')),
    fy: Object.fromEntries(Object.entries(fy).map(([f, l]) => [f, +(l.reduce((a, t) => a * (1 + t.ret), 1) * 100 - 100).toFixed(1)])), last: L.slice(-6) };
}
const V = [
  ['Sell strangle 3% away', strangle(0.03)], ['Sell strangle 5% away', strangle(0.05)], ['Sell strangle 7% away', strangle(0.07)],
  ['Sell strangle 5% away, stop at 2× premium', strangle(0.05, 2)], ['Sell strangle 3% away, stop at 2× premium', strangle(0.03, 2)],
  ['Iron condor: 5% strangle + wings 3% further', condor(0.05, 0.03)],
  ['Sell ATM straddle', straddle(null)], ['Sell ATM straddle, stop at 1.5× premium', straddle(1.5)],
];
const results = V.map(([n, f]) => summary(n, run(f)));
// NIFTY itself, same months, as a yardstick
const nRet = (() => { const a = spot.get(have[0]), b = spot.get(have.at(-1)), yrs = (Date.parse(have.at(-1)) - Date.parse(have[0])) / 365.25 / 864e5; return +((Math.pow(b / a, 1 / yrs) - 1) * 100).toFixed(1); })();
for (const r of results) console.log(r.name.padEnd(46), JSON.stringify(r.all), '| earlier', r.earlier && r.earlier.cagr, '| recent', r.recent && r.recent.cagr);
writeFileSync(join(outDir, 'options.json'), JSON.stringify({ at: new Date().toISOString(), from: have[0], to: have.at(-1), monthlyExpiries: monthly.length, niftyCagr: nRet, results }, null, 1));

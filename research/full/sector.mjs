// Sector rotation test on NSE sector indices (owner's request, 28 Dec 2026). Each month-end: rank the sectors by
// momentum, hold the top K equally from the next day's close (sector ETFs exist for most of them), 0.1% cost each way.
// Scores: average of 6- and 12-month return; or the same divided by 1-year volatility (NSE momentum-index style).
// Variants: top 2 / 3 / 4; 'safety switch' = cash while NIFTY 50 is below its 200-day average; 'trend filter' = only
// sectors above their own 200-day average. Benchmarks: NIFTY 50, all sectors equally weighted.
// Price indices (no dividends), like NIFTY. Fetches its own data from Yahoo. Usage: node sector.mjs [out-dir]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const outDir = process.argv[2] || '.';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' };
const TICKERS = {
  '^CNXIT': 'IT', '^NSEBANK': 'Bank', '^CNXAUTO': 'Auto', '^CNXFMCG': 'FMCG', '^CNXPHARMA': 'Pharma', '^CNXMETAL': 'Metal',
  '^CNXREALTY': 'Realty', '^CNXENERGY': 'Energy', '^CNXINFRA': 'Infra', '^CNXPSUBANK': 'PSU Bank', '^CNXMEDIA': 'Media',
  '^CNXPSE': 'PSE (govt companies)', '^CNXMNC': 'MNC', '^CNXCONSUM': 'Consumption', '^CNXSERVICE': 'Services', '^CNXCMDT': 'Commodities',
  'NIFTY_FIN_SERVICE.NS': 'Financial services',
};
const iso = t => new Date(t * 1000 + 19800e3).toISOString().slice(0, 10);
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
async function hist(t) {
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t)}?range=12y&interval=1d`, { headers: UA });
      const j = (await r.json()).chart.result[0], c = j.indicators.quote[0].close;
      return new Map(j.timestamp.map((x, i) => [iso(x), c[i]]).filter(x => x[1] > 0));
    } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
  }
  return null;
}
const nifty = await hist('^NSEI');
const days = [...nifty.keys()].sort().filter(d => d >= '2015-01-01'), N = days.length;
const S = [];
for (const [t, name] of Object.entries(TICKERS)) {
  const h = await hist(t); if (!h) { console.log('no data', t); continue; }
  const c = new Float64Array(N).fill(NaN); let last = NaN;
  days.forEach((d, i) => { const v = h.get(d); if (v > 0) last = v; c[i] = last; });
  const first = c.findIndex(x => x > 0);
  console.log(name.padEnd(22), t.padEnd(22), first >= 0 ? days[first] : 'none');
  if (first >= 0 && days[first] <= '2016-01-31') S.push({ t, name, c });
}
const nC = days.map(d => nifty.get(d));
console.log('sectors with 10+ years', S.length, S.map(s => s.name).join(', '));
const TEST_FROM = days.findIndex(d => d >= '2023-04-01');
const rebal = []; for (let i = 260; i < N - 1; i++) if (days[i].slice(0, 7) !== days[i + 1].slice(0, 7)) rebal.push(i);
const start = rebal[0];
const sma = (c, i, n) => { let s = 0; for (let j = i - n + 1; j <= i; j++) s += c[j]; return s / n; };
const vol = (c, i) => { let s = 0, q = 0, n = 0; for (let j = i - 251; j <= i; j++) { const r = c[j] / c[j - 1] - 1; s += r; q += r * r; n++; } return Math.sqrt(q / n - (s / n) ** 2) * Math.sqrt(252); };

function run({ top, score, regime, trend }) {
  const daily = new Float64Array(N).fill(0); let w = new Map(), turn = 0, cash = 0;
  for (let k = 0; k < rebal.length; k++) {
    const i = rebal[k], end = k + 1 < rebal.length ? rebal[k + 1] + 1 : N - 1;
    let pick = [];
    const off = regime && nC[i] < sma(nC, i, 200);
    if (!off) {
      const sc = S.map(s => { const m = (s.c[i] / s.c[i - 126] - 1 + s.c[i] / s.c[i - 252] - 1) / 2; return { s, v: score === 'vol' ? m / vol(s.c, i) : m, ok: !trend || s.c[i] > sma(s.c, i, 200) }; })
        .filter(x => x.ok).sort((a, b) => b.v - a.v);
      pick = sc.slice(0, top).map(x => x.s);
    } else cash++;
    const nw = new Map(pick.map(s => [s, 1 / pick.length]));
    let tr = 0; for (const s of new Set([...w.keys(), ...nw.keys()])) tr += Math.abs((nw.get(s) || 0) - (w.get(s) || 0));
    turn += tr; w = nw;
    // trade at the next day's close: returns from day i+2 onward belong to the new holdings
    daily[Math.min(i + 1, N - 1)] -= tr * 0.001;
    for (let j = i + 2; j <= end && j < N; j++) { let r = 0; for (const [s, x] of w) r += x * (s.c[j] / s.c[j - 1] - 1); daily[j] += r; }
  }
  return { daily, turnYear: +(turn / 2 / (rebal.length / 12)).toFixed(1), cashMonths: cash };
}
function st(daily, a, b) {
  let v = 1, pk = 1, dd = 0, s = 0, q = 0, n = 0;
  for (let i = a; i <= b; i++) { v *= 1 + daily[i]; pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); s += daily[i]; q += daily[i] ** 2; n++; }
  const sd = Math.sqrt(q / n - (s / n) ** 2) * Math.sqrt(252);
  return { cagr: +((Math.pow(v, 252 / n) - 1) * 100).toFixed(1), maxDD: +(-dd * 100).toFixed(1), sharpe: +((s / n * 252) / (sd || 1)).toFixed(2) };
}
const fy = daily => { const o = {}; let v = 1, cur = null; for (let i = start + 2; i < N; i++) { const f = fyOf(days[i]); if (f !== cur) { if (cur) o[cur] = +((v - 1) * 100).toFixed(1); cur = f; v = 1; } v *= 1 + daily[i]; } o[cur] = +((v - 1) * 100).toFixed(1); return o; };
const pack = (name, r) => ({ name, all: st(r.daily, start + 2, N - 1), earlier: st(r.daily, start + 2, TEST_FROM - 1), recent: st(r.daily, TEST_FROM, N - 1), fy: fy(r.daily), turnYear: r.turnYear, cashMonths: r.cashMonths });
const V = [
  ['Top 2 sectors', { top: 2, score: 'ret' }], ['Top 3 sectors', { top: 3, score: 'ret' }], ['Top 4 sectors', { top: 4, score: 'ret' }],
  ['Top 3, steadiness-adjusted score', { top: 3, score: 'vol' }],
  ['Top 3, safety switch (cash when NIFTY < 200-day)', { top: 3, score: 'ret', regime: true }],
  ['Top 3, only sectors above their 200-day', { top: 3, score: 'ret', trend: true }],
];
const results = V.map(([n, o]) => pack(n, run(o)));
const nD = new Float64Array(N).fill(0); for (let i = 1; i < N; i++) nD[i] = nC[i] / nC[i - 1] - 1;
const eD = new Float64Array(N).fill(0); for (let i = 1; i < N; i++) eD[i] = S.reduce((a, s) => a + (s.c[i] / s.c[i - 1] - 1), 0) / S.length;
const bench = [pack('NIFTY 50', { daily: nD }), pack('All sectors, equal weight', { daily: eD })];
for (const r of [...results, ...bench]) console.log(r.name.padEnd(50), JSON.stringify(r.all), 'earlier', JSON.stringify(r.earlier), 'recent', JSON.stringify(r.recent));
writeFileSync(join(outDir, 'sector.json'), JSON.stringify({ at: new Date().toISOString(), from: days[start], to: days[N - 1], sectors: S.map(s => s.name), results, bench }, null, 1));

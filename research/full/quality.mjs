// Accounting quality test (owner's request, 29 Dec 2026): do companies with accounting red flags do worse afterwards?
//
// Data: annual statements from Yahoo (fundamentals-timeseries, the source the app already uses; about 4–5 years per
// company), share prices from the Full-market back-test (data-*.json.gz). Banks, NBFCs and insurers are left out (no
// current assets / receivables in their statements).
// For each financial year FY (ending March), the flags use FY and FY-1 figures, and the share is "bought" on 1 July
// after FY (annual results are out by 30 May) and held 12 months. Return is measured against the average of all
// tested shares over the same months (so a market rise or fall does not count).
// Red flags:
//   cash      profit not turning into cash: operating cash flow < 50% of net profit over the two years (profit > 0)
//   recv      receivables grew 15+ points faster than sales
//   inv       inventory grew 20+ points faster than sales
//   mscore    Beneish M-score above −1.78 (the 8-factor earnings-manipulation model)
//   zscore    Altman Z'' (emerging-market version) below 1.1 (distress zone)
//   debtcash  debt up 25%+ while operating cash flow is negative
// Usage: node quality.mjs <dir with data-*.json.gz> <fin cache dir> [out dir]
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';

const [dataDir, cacheDir, outDir = '.'] = process.argv.slice(2);
mkdirSync(cacheDir, { recursive: true });
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const istDate = s => new Date(s * 1000 + 19800e3).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- prices ----------
const px = new Map();   // sym → { d: [dates], c: [closes], v: [₹ traded] }
for (const f of readdirSync(dataDir).filter(f => /^data-\d+\.json\.gz$/.test(f)).sort()) {
  const { stocks } = JSON.parse(gunzipSync(readFileSync(join(dataDir, f))));
  for (const s of Object.values(stocks)) if (s.ex === 'NSE') px.set(s.sym, { d: s.t.map(istDate), c: s.c, v: s.c.map((c, i) => c * (s.v[i] || 0)) });
}
console.log('NSE shares with prices', px.size);

// ---------- annual statements (cached) ----------
const TYPES = ['TotalRevenue', 'CostOfRevenue', 'GrossProfit', 'NetIncome', 'OperatingCashFlow', 'AccountsReceivable', 'Inventory', 'CurrentAssets', 'CurrentLiabilities',
  'TotalAssets', 'NetPPE', 'TotalDebt', 'LongTermDebt', 'StockholdersEquity', 'RetainedEarnings', 'EBIT', 'ReconciledDepreciation', 'SellingGeneralAndAdministration',
  'TotalLiabilitiesNetMinorityInterest', 'InvestmentsAndAdvances'].map(t => 'annual' + t);
const CACHE = join(cacheDir, 'fin.json.gz');
const fin = existsSync(CACHE) ? JSON.parse(gunzipSync(readFileSync(CACHE))) : {};
async function getFin(sym) {
  const now = Math.floor(Date.now() / 1000);
  const url = `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(sym + '.NS')}?type=${TYPES.join(',')}&period1=${now - 12 * 365 * 86400}&period2=${now}`;
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (r.status === 429) { await sleep(20000); continue; }
      const j = await r.json(), by = {};
      for (const res of j.timeseries?.result || []) {
        const ty = res.meta?.type?.[0]; if (!ty) continue;
        for (const v of res[ty] || []) if (v && v.asOfDate && v.reportedValue) (by[v.asOfDate] ||= {})[ty.replace('annual', '')] = v.reportedValue.raw;
      }
      return by;
    } catch (e) { await sleep(3000 * (t + 1)); }
  }
  return null;
}
const want = [...px.keys()].filter(s => !fin[s]);
console.log('statements to fetch', want.length);
for (let i = 0; i < want.length; i += 5) {
  const part = want.slice(i, i + 5), res = await Promise.all(part.map(getFin));
  part.forEach((s, k) => { if (res[k]) fin[s] = res[k]; });
  if (i % 250 === 0) { console.log('  ', i, 'fetched'); writeFileSync(CACHE, gzipSync(JSON.stringify(fin))); }
  await sleep(250);
}
writeFileSync(CACHE, gzipSync(JSON.stringify(fin)));
console.log('companies with statements', Object.values(fin).filter(x => Object.keys(x).length).length);

// ---------- flags ----------
const g0 = (x, k) => (x && isFinite(x[k]) ? x[k] : null);
// Yahoo often leaves out annual TotalRevenue for Indian companies: revenue = gross profit + cost of revenue
const g = (x, k) => k === 'TotalRevenue' ? (g0(x, k) ?? (g0(x, 'GrossProfit') != null && g0(x, 'CostOfRevenue') != null ? g0(x, 'GrossProfit') + g0(x, 'CostOfRevenue') : null)) : g0(x, k);
function flags(a, b) {   // a = FY, b = FY-1
  const f = {}, ok = v => v != null && isFinite(v);
  const S = g(a, 'TotalRevenue'), S0 = g(b, 'TotalRevenue'), NI = g(a, 'NetIncome'), NI0 = g(b, 'NetIncome'), CF = g(a, 'OperatingCashFlow'), CF0 = g(b, 'OperatingCashFlow');
  const TA = g(a, 'TotalAssets'), TA0 = g(b, 'TotalAssets'), CA = g(a, 'CurrentAssets'), CA0 = g(b, 'CurrentAssets'), CL = g(a, 'CurrentLiabilities'), CL0 = g(b, 'CurrentLiabilities');
  const AR = g(a, 'AccountsReceivable'), AR0 = g(b, 'AccountsReceivable'), INV = g(a, 'Inventory'), INV0 = g(b, 'Inventory');
  if (!(S > 0 && S0 > 0 && TA > 0 && TA0 > 0 && ok(CA) && ok(CL))) return null;
  const sg = S / S0 - 1;
  if (ok(NI) && ok(NI0) && ok(CF) && ok(CF0) && NI + NI0 > 0) f.cash = (CF + CF0) / (NI + NI0) < 0.5;
  if (AR > 0 && AR0 > 0) f.recv = (AR / AR0 - 1) - sg > 0.15;
  if (INV > 0 && INV0 > 0 && INV / S > 0.05) f.inv = (INV / INV0 - 1) - sg > 0.20;
  // Beneish M-score (8 variables)
  const GP = g(a, 'GrossProfit') ?? (ok(g(a, 'CostOfRevenue')) ? S - g(a, 'CostOfRevenue') : null), GP0 = g(b, 'GrossProfit') ?? (ok(g(b, 'CostOfRevenue')) ? S0 - g(b, 'CostOfRevenue') : null);
  const PPE = g(a, 'NetPPE'), PPE0 = g(b, 'NetPPE'), DEP = g(a, 'ReconciledDepreciation'), DEP0 = g(b, 'ReconciledDepreciation');
  const SGA = g(a, 'SellingGeneralAndAdministration'), SGA0 = g(b, 'SellingGeneralAndAdministration');
  const LTD = g(a, 'LongTermDebt') ?? 0, LTD0 = g(b, 'LongTermDebt') ?? 0;
  if (AR > 0 && AR0 > 0 && GP != null && GP0 > 0 && PPE > 0 && PPE0 > 0 && DEP > 0 && DEP0 > 0 && ok(NI) && ok(CF)) {
    const DSRI = (AR / S) / (AR0 / S0), GMI = (GP0 / S0) / (GP / S), AQI = (1 - (CA + PPE) / TA) / (1 - (CA0 + PPE0) / TA0), SGI = S / S0;
    const DEPI = (DEP0 / (DEP0 + PPE0)) / (DEP / (DEP + PPE)), SGAI = SGA > 0 && SGA0 > 0 ? (SGA / S) / (SGA0 / S0) : 1;
    const LVGI = ((CL + LTD) / TA) / ((CL0 + LTD0) / TA0), TATA = (NI - CF) / TA;
    const M = -4.84 + 0.92 * DSRI + 0.528 * GMI + 0.404 * AQI + 0.892 * SGI + 0.115 * DEPI - 0.172 * SGAI + 4.679 * TATA - 0.327 * LVGI;
    if (isFinite(M)) { f.mscore = M > -1.78; f.M = +M.toFixed(2); }
  }
  // Altman Z'' (emerging markets)
  const RE = g(a, 'RetainedEarnings'), EBIT = g(a, 'EBIT'), EQ = g(a, 'StockholdersEquity'), TL = g(a, 'TotalLiabilitiesNetMinorityInterest');
  if (ok(RE) && ok(EBIT) && ok(EQ) && TL > 0) { const Z = 6.56 * (CA - CL) / TA + 3.26 * RE / TA + 6.72 * EBIT / TA + 1.05 * EQ / TL; if (isFinite(Z)) { f.zscore = Z < 1.1; f.Z = +Z.toFixed(2); } }
  const D = g(a, 'TotalDebt'), D0 = g(b, 'TotalDebt');
  if (ok(D) && ok(D0) && ok(CF)) f.debtcash = D0 > 0 ? D / D0 - 1 > 0.25 && CF < 0 : D > 0.1 * TA && CF < 0;
  return f;
}
const KEYS = ['cash', 'recv', 'inv', 'mscore', 'zscore', 'debtcash'];

// ---------- diagnostics ----------
{ const ex = ['TCS', 'RELIANCE', 'TITAN', Object.keys(fin)[0]].find(k => fin[k] && Object.keys(fin[k]).length);
  if (ex) { const F = fin[ex], ys = Object.keys(F).sort(); console.log('sample', ex, 'dates', ys.join(' '), 'fields of last', JSON.stringify(Object.keys(F[ys.at(-1)] || {})));
    if (ys.length > 1) console.log('flags last two', JSON.stringify(flags(F[ys.at(-1)], F[ys.at(-2)]))); }
  const cnt = {}; for (const F of Object.values(fin)) for (const [d, x] of Object.entries(F)) { cnt[d.slice(5, 7)] = (cnt[d.slice(5, 7)] || 0) + 1; }
  console.log('statement months', JSON.stringify(cnt));
  const p = px.get(ex); if (p) console.log('price dates', p.d[0], p.d.at(-1), p.d.length); }

// ---------- returns ----------
function at(p, d) { let k = p.d.findIndex(x => x >= d); return k < 0 ? -1 : k; }
const obs = [];
for (const [sym, F] of Object.entries(fin)) {
  const p = px.get(sym); if (!p) continue;
  const years = Object.keys(F).filter(d => d.slice(5, 7) === '03').sort();
  for (let k = 1; k < years.length; k++) {
    const fy = years[k], prev = years[k - 1];
    if (+prev.slice(0, 4) !== +fy.slice(0, 4) - 1) continue;
    const fl = flags(F[fy], F[prev]); if (!fl) continue;
    const y = +fy.slice(0, 4), d0 = `${y}-07-01`, d1 = `${y + 1}-07-01`;
    const i0 = at(p, d0), i1 = at(p, d1);
    if (i0 < 21 || i1 < 0 || p.d[i1] > `${y + 1}-07-15`) continue;
    let v = 0; for (let j = i0 - 20; j < i0; j++) v += p.v[j]; v /= 20;
    if (v < 1e7 || p.c[i0] < 20) continue;
    let bad = false; for (let j = i0 + 1; j <= i1; j++) if (Math.abs(p.c[j] / p.c[j - 1] - 1) > 0.5) bad = true;   // unadjusted split
    if (bad) continue;
    obs.push({ sym, fy: `FY${String(y).slice(2)}`, ret: p.c[i1] / p.c[i0] - 1, n: KEYS.filter(x => fl[x]).length, known: KEYS.filter(x => fl[x] != null).length, ...fl, size: v >= 5e8 ? 'L' : v >= 5e7 ? 'M' : 'S' });
  }
}
// excess return over the average of all tested shares that year
const avgBy = {}; for (const o of obs) (avgBy[o.fy] ||= []).push(o.ret);
for (const [k, l] of Object.entries(avgBy)) avgBy[k] = l.reduce((a, b) => a + b, 0) / l.length;
for (const o of obs) o.x = o.ret - avgBy[o.fy];
console.log('observations', obs.length, Object.fromEntries(Object.entries(avgBy).map(([k, v]) => [k, +(v * 100).toFixed(1)])));

const st = L => {
  if (!L.length) return null; const x = L.map(o => o.x).sort((a, b) => a - b), n = x.length;
  return { n, avg: +(x.reduce((a, b) => a + b, 0) / n * 100).toFixed(1), median: +(x[n >> 1] * 100).toFixed(1), crash: +(100 * L.filter(o => o.ret < -0.4).length / n).toFixed(1), beat: +(100 * x.filter(v => v > 0).length / n).toFixed(0) };
};
const out = { at: new Date().toISOString(), avgReturn: avgBy, all: st(obs), byFlag: {}, byCount: {}, byYear: {}, bySize: {} };
for (const k of KEYS) {
  const known = obs.filter(o => o[k] != null);
  out.byFlag[k] = { flagged: st(known.filter(o => o[k])), clean: st(known.filter(o => !o[k])), years: Object.fromEntries(Object.keys(avgBy).sort().map(fy => [fy, { flagged: st(known.filter(o => o.fy === fy && o[k])), clean: st(known.filter(o => o.fy === fy && !o[k])) }])) };
}
const full = obs.filter(o => o.known >= 4);
for (const [lab, fn] of [['0 flags', o => o.n === 0], ['1 flag', o => o.n === 1], ['2 flags', o => o.n === 2], ['3+ flags', o => o.n >= 3]]) {
  out.byCount[lab] = st(full.filter(fn));
  out.byYear[lab] = Object.fromEntries(Object.keys(avgBy).sort().map(fy => [fy, st(full.filter(o => o.fy === fy && fn(o)))]));
  out.bySize[lab] = Object.fromEntries(['L', 'M', 'S'].map(z => [z, st(full.filter(o => o.size === z && fn(o)))]));
}
for (const k of KEYS) console.log(k.padEnd(9), 'flagged', JSON.stringify(out.byFlag[k].flagged), '| clean', JSON.stringify(out.byFlag[k].clean));
for (const [k, v] of Object.entries(out.byCount)) console.log(k.padEnd(9), JSON.stringify(v), JSON.stringify(Object.fromEntries(Object.entries(out.byYear[k]).map(([a, b]) => [a, b && b.avg]))));
writeFileSync(join(outDir, 'quality.json'), JSON.stringify(out, null, 1));

// Momentum top 30: a PAPER portfolio run live on NSE shares with the rules of the full-market momentum test
// (research/full/momentum.mjs, "NSE-style score, top 30"). No orders are ever placed: it only records what the rules
// would hold, at real NSE prices, so the owner can watch it for some months before deciding anything (28 Dec 2026).
//
// Each run (weekday evenings, GitHub Actions):
//   1. adds every NSE daily file (sec_bhavdata_full) published since the last run to the price store; when a share's
//      PREV_CLOSE differs from our last close by more than 2% it had a split, bonus or similar, and its whole history
//      (and any paper holding) is adjusted by that factor
//   2. walks the new days: after the last trading day of each month it ranks the shares at that close and trades at
//      the next day's open, 0.25% cost each way, exactly as in the test
//   3. writes momentum-live.json for the app (page "Momentum top 30")
// Rules: shares of series EQ/BE, price ₹20+, ₹5 cr+ traded a day (20-day average), 1 year of history, no move above
// 40% in a day in the last year; score = average z-score of 6- and 12-month return ÷ 1-year volatility; hold the top
// 30 equally; a holding is kept while it ranks in the top 60. Portfolio B holds cash while NIFTY 50 is below its
// 200-day average at the month-end close.
// Usage: node momentum_live.mjs <store dir> <out json>      (store dir keeps panel.json.gz and state.json)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const [storeDir, outFile] = process.argv.slice(2);
mkdirSync(storeDir, { recursive: true });
const PANEL = join(storeDir, 'panel.json.gz'), STATE = join(storeDir, 'state.json');
const KEEP_DAYS = 420, TOP = 30, COST = 0.0025, START_CAPITAL = 1e6;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const iso = d => d.toISOString().slice(0, 10);
const istToday = () => iso(new Date(Date.now() + 19800e3));

// ---------- price store ----------
let P = existsSync(PANEL) ? JSON.parse(gunzipSync(readFileSync(PANEL))) : { days: [], s: {} };   // s[sym] = { o, h, l, c, v (₹ traded), q (shares traded) }
if (P.days.length && !P.v2) P = { days: [], s: {} };   // older store without high/low: rebuild
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function bhav(date) {   // → Map(sym → {o, c, prev, v}) or null when there is no file (holiday / not yet out)
  const [y, m, d] = date.split('-');
  const url = `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`;
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://www.nseindia.com/', Accept: 'text/csv,*/*' } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text(), lines = txt.trim().split(/\r?\n/), head = lines[0].split(',').map(x => x.trim());
      const col = n => head.indexOf(n);
      const iD = col('DATE1'), iS = col('SYMBOL'), iSe = col('SERIES'), iO = col('OPEN_PRICE'), iH = col('HIGH_PRICE'), iL = col('LOW_PRICE'), iC = col('CLOSE_PRICE'), iP = col('PREV_CLOSE'), iT = col('TURNOVER_LACS'), iQ = col('TTL_TRD_QNTY');
      if (iS < 0 || iC < 0) throw new Error('unexpected columns');
      // NSE answers some holiday dates with another day's file: use a file only if its own date is the one asked for
      const fileDate = iD >= 0 ? new Date(lines[1].split(',')[iD].trim() + ' UTC') : null;
      if (!fileDate || isNaN(fileDate) || iso(fileDate) !== date) { console.log('  ', date, 'file is dated', fileDate && !isNaN(fileDate) ? iso(fileDate) : '?', '- skipped'); return null; }
      const out = new Map();
      for (const l of lines.slice(1)) {
        const p = l.split(',').map(x => x.trim());
        if (COMPANIES && !COMPANIES.has(p[iS])) continue;   // companies only: no ETFs, bonds or funds
        if (!/^(EQ|BE)$/.test(p[iSe])) continue;
        const c = +p[iC], o = +p[iO], prev = +p[iP], v = +p[iT] * 1e5, hh = +p[iH], ll = +p[iL], q = +p[iQ];
        if (c > 0) { const O = o > 0 ? o : c; out.set(p[iS], { o: O, h: Math.max(hh > 0 ? hh : c, O, c), l: Math.min(ll > 0 ? ll : c, O, c), c, prev, v: isFinite(v) ? v : 0, q: isFinite(q) ? q : 0 }); }
      }
      return out.size > 500 ? out : null;
    } catch (e) { if (t === 2) { console.log('  ', date, 'failed:', e.message); return null; } await sleep(3000 * (t + 1)); }
  }
}

function datesAfter(last, until) {
  const out = []; const d = new Date((last || iso(new Date(Date.parse(until) - 610 * 864e5))) + 'T00:00:00Z');
  // weekends too: NSE sometimes trades on them (Diwali Muhurat session, budget-day Saturdays); a missing session would
  // make the next day's PREV_CLOSE look like a corporate action
  for (d.setUTCDate(d.getUTCDate() + 1); iso(d) <= until; d.setUTCDate(d.getUTCDate() + 1)) out.push(iso(d));
  return out;
}

// NSE's list of listed companies (ETFs, bonds and funds are not on it); the test used company lists too
let COMPANIES = null;
for (let t = 0; t < 4 && !COMPANIES; t++) {
  try {
    const r = await fetch('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv', { headers: { 'User-Agent': UA, Referer: 'https://www.nseindia.com/' } });
    if (r.ok) { const set = new Set((await r.text()).trim().split(/\r?\n/).slice(1).map(l => l.split(',')[0].trim()).filter(Boolean)); if (set.size > 1000) COMPANIES = set; }
  } catch (e) { /* retry */ }
  if (!COMPANIES) await sleep(5000 * (t + 1));
}
if (COMPANIES) {
  P.companies = [...COMPANIES];
  for (const k of Object.keys(P.s)) if (!COMPANIES.has(k)) delete P.s[k];   // drop ETFs etc. kept by an earlier run
} else if (P.companies && P.companies.length > 1000) { COMPANIES = new Set(P.companies); console.log('NSE company list not read: using the one from the last run'); }
else throw new Error('could not read NSE company list (EQUITY_L.csv)');
console.log('companies on NSE list', COMPANIES.size);

// ---------- splits and bonus issues ----------
// NSE's daily file does not adjust PREV_CLOSE for most of them, so a 1:1 bonus looks like a 50% fall. The ex-dates and
// ratios come from NSE's corporate-actions list; an action is applied when the price jump on its ex-date matches the
// ratio (so it is never applied twice). Backup when the list can't be read: a fall of over 40% in a day that matches a
// common ratio (1/2, 1/3, 1/4, 1/5, 1/10, 2/3, 2/5) within 2% is treated as a split or bonus.
async function nseActions(from, to) {
  const ddmmyyyy = d => d.split('-').reverse().join('-');
  // curl, not fetch: NSE's site turns away Node's built-in client
  const jar = join(storeDir, 'nse-cookies.txt');
  const curl = (url, accept, ref) => execFileSync('curl', ['-sS', '--compressed', '-m', '40', '-b', jar, '-c', jar, '-A', UA, '-H', 'Accept: ' + accept, '-H', 'Accept-Language: en-US,en;q=0.9', '-H', 'Referer: ' + ref, url], { maxBuffer: 64e6 }).toString();
  curl('https://www.nseindia.com/companies-listing/corporate-filings-actions', 'text/html', 'https://www.nseindia.com/');
  const out = [];
  // in chunks of 3 months (the API is slow on long ranges)
  for (let a = new Date(from + 'T00:00:00Z'); iso(a) <= to; a.setUTCMonth(a.getUTCMonth() + 3)) {
    const b = new Date(a); b.setUTCMonth(b.getUTCMonth() + 3); b.setUTCDate(b.getUTCDate() - 1);
    const url = `https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date=${ddmmyyyy(iso(a))}&to_date=${ddmmyyyy(iso(b) > to ? to : iso(b))}`;
    let j = null;
    for (let t = 0; t < 3 && !Array.isArray(j); t++) { try { j = JSON.parse(curl(url, 'application/json', 'https://www.nseindia.com/companies-listing/corporate-filings-actions')); } catch (e) { await sleep(3000); } }
    if (!Array.isArray(j)) throw new Error('corporate actions not JSON');
    out.push(...j); await sleep(800);
  }
  return out;
}
function factorOf(subject) {   // price factor on the ex-date (new price ÷ old price), or null
  const t = String(subject || '').replace(/\s+/g, ' ');
  let m = t.match(/split|sub-?division/i) && t.match(/from (?:rs\.?|re\.?|₹)?\s*([\d.]+).*?to (?:rs\.?|re\.?|₹)?\s*([\d.]+)/i);
  if (m && +m[1] > 0 && +m[2] > 0) return +m[2] / +m[1];
  m = t.match(/bonus\D*(\d+)\s*:\s*(\d+)/i);
  if (m && +m[1] > 0 && +m[2] > 0) return +m[2] / (+m[1] + +m[2]);
  m = t.match(/consolidation.*?from (?:rs\.?|re\.?)?\s*([\d.]+).*?to (?:rs\.?|re\.?)?\s*([\d.]+)/i);
  if (m && +m[1] > 0 && +m[2] > 0) return +m[2] / +m[1];
  return null;
}
function applyFactor(sym, k, f, why) {   // scale this share's prices before day k by f
  const s = P.s[sym]; if (!s) return;
  for (let j = 0; j < k; j++) { for (const x of ['o', 'h', 'l', 'c']) if (s[x][j] > 0) s[x][j] *= f; if (s.q[j] > 0) s.q[j] /= f; }
  adjustments.push({ date: P.days[k], sym, factor: +f.toFixed(4), why });
  if (S) for (const pf of Object.values(S.pf)) { const h = pf.hold[sym]; if (h && h.since < P.days[k]) { h.q /= f; h.entry *= f; } }
}
const jumpAt = (s, k) => { let a = null; for (let j = k - 1; j >= 0 && j >= k - 10; j--) if (s.c[j] > 0) { a = s.c[j]; break; } return a && s.c[k] > 0 ? s.c[k] / a : null; };
async function splitsAndBonuses() {
  const idx = new Map(P.days.map((d, i) => [d, i]));
  let acts = null;
  try { acts = await nseActions(P.days[1], P.days.at(-1)); console.log('corporate actions read', acts.length); } catch (e) { console.log('corporate actions not read:', e.message, '- using the ratio check'); }
  if (acts) for (const a of acts) {
    const f = factorOf(a.subject), sym = a.symbol, d = a.exDate ? iso(new Date(a.exDate + ' UTC')) : null;
    if (!f || !P.s[sym] || !d || !idx.has(d)) continue;
    const k = idx.get(d), r = jumpAt(P.s[sym], k);
    if (r && Math.abs(r / f - 1) < 0.25) applyFactor(sym, k, f, a.subject.slice(0, 80));
  }
  const COMMON = [1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 10, 2 / 3, 2 / 5];
  for (const [sym, s] of Object.entries(P.s)) for (let k = 1; k < P.days.length; k++) {
    const r = jumpAt(s, k); if (!r || r > 0.6) continue;
    const f = COMMON.find(x => Math.abs(r / x - 1) < 0.02); if (f) applyFactor(sym, k, f, 'ratio check');
  }
}

const S = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null;
const adjustments = [];
async function addDays() {
  const want = datesAfter(P.days.at(-1), istToday());
  console.log('days to fetch', want.length, want[0] || '', '→', want.at(-1) || '');
  // fetch a few at a time, add in date order
  const got = new Map();
  for (let k = 0; k < want.length; k += 4) {
    const part = want.slice(k, k + 4), res = await Promise.all(part.map(bhav));
    part.forEach((d, i) => res[i] && got.set(d, res[i]));
  }
  for (const d of want) {
    const b = got.get(d); if (!b) continue;
    const n = P.days.length; P.days.push(d);
    for (const [sym, x] of b) {
      let s = P.s[sym];
      if (!s) { s = P.s[sym] = Object.fromEntries(['o', 'h', 'l', 'c', 'v', 'q'].map(k => [k, new Array(n).fill(null)])); }
      // corporate action: NSE's PREV_CLOSE is adjusted on the ex-date
      let lastC = null; for (let j = n - 1; j >= 0 && j >= n - 10; j--) if (s.c[j] > 0) { lastC = s.c[j]; break; }
      if (lastC && x.prev > 0 && Math.abs(x.prev / lastC - 1) > 0.02) {
        const f = x.prev / lastC;
        for (let j = 0; j < n; j++) for (const k of ['o', 'h', 'l', 'c']) if (s[k][j] > 0) s[k][j] *= f;
        for (let j = 0; j < n; j++) if (s.q[j] > 0) s.q[j] /= f;
        adjustments.push({ date: d, sym, factor: +f.toFixed(4) });
        if (S) for (const pf of Object.values(S.pf)) { const h = pf.hold[sym]; if (h) { h.q /= f; h.entry *= f; } }
      }
      for (const k of ['o', 'h', 'l', 'c', 'v', 'q']) s[k].push(x[k]);
    }
    for (const s of Object.values(P.s)) if (s.c.length < P.days.length) for (const k of ['o', 'h', 'l', 'c', 'v', 'q']) s[k].push(null);
  }
  // keep the last KEEP_DAYS days; drop shares with no trade in that window
  const cut = Math.max(0, P.days.length - KEEP_DAYS);
  if (cut) { P.days = P.days.slice(cut); for (const k of Object.keys(P.s)) { const s = P.s[k]; for (const f of ['o', 'h', 'l', 'c', 'v', 'q']) s[f] = s[f].slice(cut); } }
  for (const k of Object.keys(P.s)) if (!P.s[k].c.some(x => x > 0)) delete P.s[k];
}

await addDays();
await splitsAndBonuses();
const days = P.days, N = days.length;
console.log('store', N, 'days', days[0], '→', days[N - 1], 'shares', Object.keys(P.s).length, 'adjusted', adjustments.length);
if (N < 260) throw new Error('need at least 260 days of prices');
if (process.env.STORE_ONLY) { P.v2 = true; writeFileSync(PANEL, gzipSync(JSON.stringify(P))); process.exit(0); }

// last close carried forward (for valuation)
const closeAt = (s, i) => { for (let j = i; j >= 0 && j >= i - 10; j--) if (s.c[j] > 0) return s.c[j]; return null; };

// ---------- NIFTY 50 ----------
const nifty = new Map();
try {
  const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=2y&interval=1d', { headers: { 'User-Agent': UA } });
  const j = (await r.json()).chart.result[0], c = j.indicators.quote[0].close;
  j.timestamp.forEach((t, i) => c[i] && nifty.set(iso(new Date(t * 1000 + 19800e3)), c[i]));
} catch (e) { console.log('NIFTY fetch failed', e.message); }
const nOn = i => { for (let j = i; j >= 0; j--) { const v = nifty.get(days[j]); if (v) return v; } return null; };
const above200 = i => {   // NIFTY close above its 200-day average (on NIFTY's own calendar up to that date)
  const ds = [...nifty.keys()].filter(d => d <= days[i]).sort(); if (ds.length < 200) return null;
  const last = ds.slice(-200).map(d => nifty.get(d)); return last[199] > last.reduce((a, b) => a + b, 0) / 200;
};

// ---------- ranking (same rules as the test) ----------
function features(sym, i) {
  const s = P.s[sym];
  if (i < 260 || !(s.c[i] > 0) || s.c[i] < 20) return null;
  let v = 0, k = 0; for (let j = i - 19; j <= i; j++) if (s.v[j] != null) { v += s.v[j]; k++; }
  if (k < 15 || v / k < 5e7) return null;
  const c0 = closeAt(s, i - 252), c6 = closeAt(s, i - 126);
  if (!(c0 > 0 && c6 > 0)) return null;
  let sum = 0, sq = 0, n = 0, hi = 0;
  for (let j = i - 251; j <= i; j++) { const a = s.c[j - 1], b = s.c[j]; if (b > hi) hi = b; if (!(a > 0 && b > 0)) continue; const r = b / a - 1; if (Math.abs(r) > 0.4) return null; sum += r; sq += r * r; n++; }
  if (n < 200) return null;
  const vol = Math.sqrt(Math.max(1e-12, sq / n - (sum / n) ** 2)) * Math.sqrt(252);
  return { r12: s.c[i] / c0 - 1, r6: s.c[i] / c6 - 1, vol, price: s.c[i], val: v / k, near: s.c[i] / hi };
}
const zs = a => { const m = a.reduce((x, y) => x + y, 0) / a.length, sd = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) || 1; return a.map(x => (x - m) / sd); };
function rank(i) {
  const f = []; for (const sym of Object.keys(P.s)) { const x = features(sym, i); if (x) f.push({ sym, ...x }); }
  if (f.length < TOP * 3) return { eligible: f.length, list: [] };
  const a = zs(f.map(x => x.r6 / x.vol)), b = zs(f.map(x => x.r12 / x.vol));
  const list = f.map((x, k) => ({ ...x, score: (a[k] + b[k]) / 2 })).sort((p, q) => q.score - p.score);
  // 'calm' list: the same score, among the calmer half of eligible shares only (lower 1-year volatility)
  const med = f.map(x => x.vol).sort((p, q) => p - q)[f.length >> 1];
  return { eligible: f.length, list, calm: list.filter(x => x.vol <= med) };
}

// ---------- paper portfolios ----------
const PF = [
  { id: 'always', name: 'Always invested', regime: false },
  { id: 'safety', name: 'With safety switch (cash when NIFTY is below its 200-day average)', regime: true },
  { id: 'calm', name: 'Calm momentum (the strongest 30 among the steadier half of shares)', regime: false, calm: true },
];
const newPf = () => ({ cash: START_CAPITAL, hold: {}, hist: [], trades: [], started: null });
const state = S || { created: days[N - 1], lastDay: days[N - 1], pf: Object.fromEntries(PF.map(p => [p.id, { cash: START_CAPITAL, hold: {}, hist: [], trades: [], started: null }])), niftyBase: null, rebalances: [] };

function value(pf, i, atOpen) {
  let v = pf.cash;
  for (const [sym, h] of Object.entries(pf.hold)) { const s = P.s[sym]; const px = s ? (atOpen && s.o[i] > 0 ? s.o[i] : closeAt(s, atOpen ? i - 1 : i)) : null; v += h.q * (px || h.last || h.entry); }
  return v;
}
function rebalance(pf, cfg, i, rankedAll) {
  const ranked = cfg.calm ? { ...rankedAll, list: rankedAll.calm || [] } : rankedAll;
  const off = cfg.regime && above200(i - 1) === false;
  const pos = new Map(ranked.list.map((x, k) => [x.sym, k]));
  let target = [];
  if (!off && ranked.list.length) {
    target = Object.keys(pf.hold).filter(sym => (pos.get(sym) ?? 1e9) < 2 * TOP);
    for (const x of ranked.list) { if (target.length >= TOP) break; if (!target.includes(x.sym)) target.push(x.sym); }
  }
  const px = sym => { const s = P.s[sym]; return s && s.o[i] > 0 ? s.o[i] : s ? closeAt(s, i - 1) : null; };
  const v = value(pf, i, true), w = target.length ? v / target.length : 0;
  let traded = 0; const newHold = {}, trades = [];
  for (const sym of target) {
    const p = px(sym); if (!(p > 0)) continue;
    const old = pf.hold[sym], oldQ = old ? old.q : 0, q = w / p;
    traded += Math.abs(q - oldQ) * p;
    if (!old) trades.push({ d: days[i], sym, side: 'BUY', px: +p.toFixed(2) });
    newHold[sym] = { q, entry: old ? old.entry : p, since: old ? old.since : days[i] };
  }
  for (const [sym, h] of Object.entries(pf.hold)) if (!newHold[sym]) { const p = px(sym) || h.entry; traded += h.q * p; trades.push({ d: days[i], sym, side: 'SELL', px: +p.toFixed(2), ret: +((p / h.entry - 1) * 100).toFixed(1) }); }
  const cost = traded * COST;
  if (target.length) { const f = (v - cost) / v; for (const h of Object.values(newHold)) h.q *= f; pf.cash = 0; } else pf.cash = v - cost;
  pf.hold = newHold; pf.trades.push(...trades);
  return { off, n: target.length, cost: Math.round(cost) };
}

for (const cfg of PF) if (!state.pf[cfg.id]) state.pf[cfg.id] = newPf();   // a portfolio added later starts at the next month-end
let start = days.indexOf(state.lastDay) + 1;
if (start <= 0) start = N;   // nothing new (or the last processed day fell out of the store)
for (let i = Math.max(1, start); i < N; i++) {
  const monthEnd = days[i].slice(0, 7) !== days[i - 1].slice(0, 7) && days[i - 1] >= state.created;
  if (monthEnd) {
    const ranked = rank(i - 1), rec = { rankedOn: days[i - 1], tradedOn: days[i], eligible: ranked.eligible, niftyAbove200: above200(i - 1) };
    for (const cfg of PF) {
      const pf = state.pf[cfg.id];
      if (!pf.started) { pf.started = days[i - 1]; pf.hist.push([days[i - 1], START_CAPITAL]); }
      rec[cfg.id] = rebalance(pf, cfg, i, ranked);
    }
    if (!state.niftyBase) { state.niftyBase = { d: days[i - 1], v: nOn(i - 1) }; state.nh = [[days[i - 1], nOn(i - 1)]]; }
    state.rebalances.push(rec);
    console.log('rebalanced', JSON.stringify(rec));
  }
  for (const cfg of PF) { const pf = state.pf[cfg.id]; if (pf.started) pf.hist.push([days[i], Math.round(value(pf, i, false))]); }
  if (state.niftyBase) state.nh.push([days[i], nOn(i)]);
  state.lastDay = days[i];
}
state.lastDay = days[N - 1];

// ---------- output for the app ----------
const L = N - 1, now = rank(L);
const nextMonth = (() => { const [y, m] = days[L].split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }); })();
const out = {
  updated: new Date().toISOString(), asOf: days[L], created: state.created, eligible: now.eligible, capital: START_CAPITAL,
  nextRebalance: `After the last trading day of ${nextMonth}: ranked at that day's close, traded at the next day's open.`,
  niftyAbove200: above200(L), nifty: state.niftyBase ? { base: state.niftyBase, now: { d: days[L], v: nOn(L) } } : null,
  niftyHist: state.niftyBase && state.niftyBase.v ? state.nh.map(([d, v]) => [d, v ? Math.round(START_CAPITAL * v / state.niftyBase.v) : null]) : [],
  calmTop: (now.calm || []).slice(0, 30).map(x => x.sym),
  top: now.list.slice(0, 60).map((x, k) => ({ rank: k + 1, sym: x.sym, price: +x.price.toFixed(2), r6: +(x.r6 * 100).toFixed(1), r12: +(x.r12 * 100).toFixed(1), vol: +(x.vol * 100).toFixed(0), valCr: +(x.val / 1e7).toFixed(1), near: +(x.near * 100).toFixed(0), score: +x.score.toFixed(2) })),
  portfolios: PF.map(cfg => {
    const pf = state.pf[cfg.id], pos = new Map(now.list.map((x, k) => [x.sym, k + 1]));
    const hold = Object.entries(pf.hold).map(([sym, h]) => { const p = closeAt(P.s[sym] || { c: [] }, L) || h.entry; return { sym, qty: +h.q.toFixed(2), entry: +h.entry.toFixed(2), since: h.since, price: +p.toFixed(2), value: Math.round(h.q * p), ret: +((p / h.entry - 1) * 100).toFixed(1), rank: pos.get(sym) || null }; }).sort((a, b) => b.ret - a.ret);
    return { id: cfg.id, name: cfg.name, started: pf.started, value: pf.hist.length ? pf.hist.at(-1)[1] : START_CAPITAL, cash: Math.round(pf.cash), hold, hist: pf.hist, trades: pf.trades.slice(-120).reverse() };
  }),
  rebalances: state.rebalances.slice(-24).reverse(),
  adjustments: adjustments.slice(-40),
};
writeFileSync(outFile, JSON.stringify(out));
writeFileSync(STATE, JSON.stringify(state));
P.v2 = true;
writeFileSync(PANEL, gzipSync(JSON.stringify(P)));
console.log('as of', out.asOf, 'eligible', out.eligible, 'top 5', out.top.slice(0, 5).map(x => x.sym).join(' '), 'portfolios', out.portfolios.map(p => p.value).join(' / '));

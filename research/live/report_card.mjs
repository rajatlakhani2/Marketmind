// Live report card (owner's request, 29 Dec 2026): every evening, run MarketMind's own engine (the same code the app
// uses, loaded headless) on every NSE company trading ₹1 cr+ a day, and record as PAPER trades:
//   • the app's Buy calls ('Buy' = buy at today's price, 'Buy on dip' = buy only if the price comes down to the zone)
//   • every signal of the strategies that count in the call (Proven / Watch tiers) — Golden Cross etc.
// Each trade then runs with exactly the back-test's rules (research/full/replay.mjs simulate): filled at the next open
// when the entry is at today's price, otherwise when the price reaches the entry within 10 days; stop checked before
// target; out after 30 days at the close; 0.25% costs. Results are in R (₹ made or lost per ₹1 risked) so they can
// be compared with the 10-year test. Also kept per trade: share size and whether a Stock 360 warning was on that day
// (heavy-volume gap-down, or sell zone + rejection candle on a mid/small share), to check those warnings live.
// No orders, ever. Delivery % and promoter buying (used by the app when NSE answers) are not available here.
// Also writes the evening alerts file (4th argument): today's Golden Cross and other counted signals, the app's Buy
// calls and today's warnings for every share checked, plus the momentum paper portfolio's swaps when it rebalanced
// today (5th argument: momentum-live.json). The site matches it with each user's watchlist and holdings.
// Usage: node report_card.mjs <store dir with panel.json.gz> <state.json> <out json> [alerts json] [momentum json]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadApp } from '../full/appctx.mjs';

const [storeDir, stateFile, outFile, alertsFile, momentumFile] = process.argv.slice(2);
const EV = { signals: {}, buy: [], warn: {} };   // today's events for the alerts file
const P = JSON.parse(gunzipSync(readFileSync(storeDir + '/panel.json.gz')));
const days = P.days, N = days.length;
const app = loadApp();
const { MarketData, KS001, Conditions, MarketMindLibrary, Consensus, MindGuru, Tiers } = app;
const STRATS = MarketMindLibrary.STRATEGIES.filter(s => Consensus.LEVELS[s.id]);
const check = (c, d) => Conditions.check(c, d);
const COUNTED = STRATS.filter(s => Tiers.info(s.id).weight > 0).map(s => s.id);
const NAMES = Object.fromEntries([...STRATS.map(s => [s.id, app.Plain ? app.Plain.name(s.id, s.name) : s.name]), ['__buy', "App's Buy call"], ['__dip', "App's Buy-on-dip call"]]);
const EXPECT = { lib_s_golden_cross: 0.134, lib_s_high52: 0.095, lib_s_supertrend_flip: 0.05, lib_s_moving_momentum: 0.06 };   // full-market test, avg R per trade
const COST = 0.25, ENTRY_BARS = 10, HOLD_BARS = 30;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
console.log('days', N, days[0], '→', days[N - 1], 'counted strategies', COUNTED.join(', '));

// ---------- NIFTY above its 200-day average (the engine's market filter) ----------
let niftyUp = null;
try {
  const j = (await (await fetch('https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=2y&interval=1d', { headers: { 'User-Agent': UA } })).json()).chart.result[0];
  const c = j.indicators.quote[0].close.filter(x => x > 0); const a = c.slice(-200).reduce((x, y) => x + y, 0) / 200; niftyUp = c.at(-1) > a;
} catch (e) { console.log('NIFTY not read', e.message); }

const barsOf = s => { const b = []; for (let i = 0; i < N; i++) if (s.c[i] > 0 && s.o[i] > 0) b.push({ i, time: Date.parse(days[i] + 'T10:00:00Z'), open: s.o[i], high: s.h[i], low: s.l[i], close: s.c[i], volume: s.q[i] || 0 }); return b; };

// ---------- paper trade, live: same rules as replay.mjs simulate(), but reporting where it stands today ----------
function track(p, bars, from) {   // from = index in bars of the first day after the signal
  const long = p.side !== 'short';
  if (!(long ? p.stop < p.entry && p.entry < p.target : p.target < p.entry && p.entry < p.stop)) return { st: 'invalid' };
  if (from >= bars.length) return { st: 'waiting' };
  let fill = null, fi = -1;
  for (let i = from; i <= from + ENTRY_BARS - 1 && i < bars.length; i++) {
    const b = bars[i];
    if (p.market) { fill = b.open; fi = i; break; }
    if (long ? b.low <= p.entry : b.high >= p.entry) { fill = long ? Math.min(b.open, p.entry) : Math.max(b.open, p.entry); fi = i; break; }
  }
  if (fill == null) return from + ENTRY_BARS - 1 < bars.length ? { st: 'noEntry' } : { st: 'waiting' };
  const risk = Math.abs(fill - p.stop);
  if (!(risk > 0) || (long ? fill <= p.stop : fill >= p.stop)) return { st: 'invalid', why: 'opened beyond the stop' };
  const end = fi + HOLD_BARS; let stop = p.stop, half = null, exit = null, ei = -1, why = null;
  const halfAt = p.partial ? fill + p.partial * risk : null;
  for (let j = fi; j <= end && j < bars.length; j++) {
    const b = bars[j], open = j === fi ? fill : b.open;
    if (halfAt != null && half == null) {
      if (b.low <= stop) { exit = Math.min(open, stop); ei = j; why = 'stop'; break; }
      if (b.high >= halfAt) { half = Math.max(open, halfAt); stop = fill; if (b.high >= p.target) { exit = Math.max(open, p.target); ei = j; why = 'target'; break; } }
      continue;
    }
    if (b.low <= stop) { exit = Math.min(open, stop); ei = j; why = half != null ? 'breakeven' : 'stop'; break; }
    if (b.high >= p.target) { exit = Math.max(open, p.target); ei = j; why = 'target'; break; }
  }
  if (exit == null && end < bars.length) { exit = bars[end].close; ei = end; why = 'time'; }
  const R = px => { const full = (px - fill) / risk; return (half != null ? 0.5 * (half - fill) / risk + 0.5 * full : full) - (COST / 100) * fill / risk; };
  const base = { fill: +fill.toFixed(2), fillDate: days[bars[fi].i], risk: +risk.toFixed(2) };
  if (exit == null) { const last = bars.at(-1); return { st: 'open', ...base, now: last.close, r: +R(last.close).toFixed(3), held: bars.length - 1 - fi }; }
  return { st: 'closed', ...base, exit: +exit.toFixed(2), exitDate: days[bars[ei].i], why, r: +R(exit).toFixed(3), held: ei - fi };
}

// ---------- warnings the app shows in Stock 360 ----------
function warnings(bars, cs, val20cr, todayOnly) {
  const w = [];
  for (let k = bars.length - 1; k >= Math.max(51, bars.length - (todayOnly ? 1 : 10)); k--) {
    const x = bars[k], pc = bars[k - 1].close; if (!(pc >= 20)) continue;
    const gap = x.open / pc - 1; if (gap > -0.04 || gap < -0.35) continue;
    let sum = 0; for (let j = k - 50; j < k; j++) sum += bars[j].close * bars[j].volume;
    const avg = sum / 50, rng = x.high - x.low;
    if (avg >= 1e7 && x.close * x.volume >= 3 * avg && rng > 0 && (x.close - x.low) / rng < 0.5) { w.push('gapdown'); break; }
  }
  const zr = cs.results.find(r => r.id === 'lib_s_zone_candle_short');
  if (zr && zr.status === 'Active' && val20cr < 50) w.push('sellzone');
  return w;
}

// ---------- state ----------
const S = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { started: null, lastDay: null, sig: [] };
const today = days[N - 1];
const isNewDay = S.lastDay !== today;
let scanned = 0, added = 0;
const t0 = Date.now();
// the days to scan: every day since the last run (up to 5, if a run was missed), else none
const scanDays = []; { const last = S.lastDay ? days.indexOf(S.lastDay) : N - 2; for (let t = Math.max(last + 1, N - 5); t < N; t++) scanDays.push(t); }
for (const T of isNewDay ? scanDays : []) {
  const day = days[T];
  // which trades are still running on that day (one trade per share and strategy at a time)
  for (const x of S.sig) if (x.st === 'waiting' || x.st === 'open') { const s = P.s[x.sym]; if (s) { const b = barsOf(s).filter(b => b.i <= T), k = b.findIndex(y => days[y.i] === x.d); if (k >= 0) { const f = b[k].close / x.px; Object.assign(x, track({ side: 'long', entry: x.entry * f, stop: x.stop * f, target: x.target * f, market: x.market }, b, k + 1)); } } }
  const busy = new Set(S.sig.filter(x => x.st === 'waiting' || x.st === 'open').map(x => x.sym + '|' + x.s));
  for (const [sym, s] of Object.entries(P.s)) {
    if (!(s.c[T] > 0)) continue;
    let v = 0, k = 0; for (let j = T - 19; j <= T; j++) if (s.v[j] != null) { v += s.v[j]; k++; }
    const val20 = k ? v / k : 0; if (val20 < 1e7 || s.c[T] < 20) continue;   // ₹1 cr a day, price ₹20+
    const bars = barsOf(s).filter(b => b.i <= T); if (bars.length < 300) continue;
    let ok = true; for (let j = bars.length - 260; j < bars.length; j++) if (Math.abs(bars[j].open / bars[j - 1].close - 1) > 0.25) ok = false;
    if (!ok) continue;   // a jump the store could not explain (unadjusted corporate action)
    try {
      const window = bars.slice(-400), weekly = MarketData.aggregateByPeriod(bars, 'week').slice(0, -1), monthly = MarketData.aggregateByPeriod(bars, 'month').slice(0, -1);
      if (weekly.length < 25 || monthly.length < 12) continue;
      const md = MarketData.buildMarketData({ symbol: sym, timeframe: '1d', candles: window, meta: null, source: 'History' });
      const ks = KS001.analyze({ price: md.price, ltf: { tf: '1d', candles: window }, itf: { tf: '1w', candles: weekly.slice(-200) }, htf: { tf: '1mo', candles: monthly.slice(-120) } });
      const cs = Consensus.run({ md, ks, strategies: STRATS, check, market: niftyUp == null ? undefined : niftyUp });
      if (T === N - 1) scanned++;
      const plans = MindGuru.projections(cs, md, ks, day).filter(p => p.side === 'long' && (COUNTED.includes(p.strategyId) || p.strategyId === '__verdict'));
      if (T === N - 1) {   // evening alerts: what happened today on this share
        const sig = plans.filter(p => p.strategyId !== '__verdict').map(p => p.strategyId);
        if (sig.length) EV.signals[sym] = sig;
        if (plans.some(p => p.strategyId === '__verdict') && cs.conclusion.verdict === 'Buy') EV.buy.push(sym);
        const wt = warnings(bars, cs, val20 / 1e7, true); if (wt.length) EV.warn[sym] = wt;
      }
      if (!plans.length) continue;
      const cr = val20 / 1e7, size = cr >= 50 ? 'L' : cr >= 5 ? 'M' : 'S', warn = warnings(bars, cs, cr);
      for (const p of plans) {
        const id = p.strategyId === '__verdict' ? (cs.conclusion.verdict === 'Buy' ? '__buy' : '__dip') : p.strategyId;
        if (busy.has(sym + '|' + id)) continue;
        const market = id === '__buy' || Math.abs(p.entry / md.price - 1) < 0.003;
        S.sig.push({ d: day, sym, s: id, px: +md.price.toFixed(2), entry: +p.entry.toFixed(2), stop: +p.stop.toFixed(2), target: +p.target.toFixed(2), market, size, valCr: +cr.toFixed(1), warn, up: niftyUp, st: 'waiting' });
        busy.add(sym + '|' + id); added++;
      }
    } catch (e) { /* one share failing never stops the run */ }
  }
  console.log('scanned', day);
  if (!S.started) S.started = day;
}
S.lastDay = today;
console.log('scanned', scanned, 'new paper trades', added, 'in', ((Date.now() - t0) / 1000).toFixed(0) + 's');

// ---------- update every trade from the price store ----------
for (const x of S.sig) {
  if (x.st === 'closed' || x.st === 'noEntry' || x.st === 'invalid') continue;
  const s = P.s[x.sym]; if (!s) continue;
  const bars = barsOf(s), k = bars.findIndex(b => days[b.i] === x.d); if (k < 0) continue;
  const f = bars[k].close / x.px;   // a split or bonus since the signal: scale the plan with the prices
  const p = { side: 'long', entry: x.entry * f, stop: x.stop * f, target: x.target * f, market: x.market };
  Object.assign(x, track(p, bars, k + 1), { adj: Math.abs(f - 1) > 0.01 ? +f.toFixed(4) : undefined });
}

// ---------- summary ----------
const grp = (L) => {
  const closed = L.filter(x => x.st === 'closed'), open = L.filter(x => x.st === 'open'), r = closed.map(x => x.r);
  return { signals: L.length, waiting: L.filter(x => x.st === 'waiting').length, noEntry: L.filter(x => x.st === 'noEntry').length, open: open.length, closed: closed.length,
    wins: r.filter(v => v > 0).length, avgR: r.length ? +(r.reduce((a, b) => a + b, 0) / r.length).toFixed(3) : null,
    openAvgR: open.length ? +(open.reduce((a, x) => a + x.r, 0) / open.length).toFixed(3) : null,
    targets: closed.filter(x => x.why === 'target').length, stops: closed.filter(x => x.why === 'stop').length };
};
const by = (key, vals) => Object.fromEntries(vals.map(v => [v, grp(S.sig.filter(x => key(x) === v))]));
const ids = ['__buy', '__dip', ...COUNTED];
const out = {
  updated: new Date().toISOString(), asOf: today, started: S.started, niftyUp, scanned: isNewDay ? scanned : S.scanned, names: NAMES, expect: EXPECT, counted: COUNTED,
  all: grp(S.sig.filter(x => x.s !== '__dip')), byStrategy: by(x => x.s, ids), bySize: by(x => x.size, ['L', 'M', 'S']),
  byWarn: { none: grp(S.sig.filter(x => x.s === '__buy' && !x.warn.length)), warned: grp(S.sig.filter(x => x.s === '__buy' && x.warn.length)) },
  today: S.sig.filter(x => x.d === today).map(({ d, sym, s, entry, stop, target, market, size, warn }) => ({ sym, s, entry, stop, target, market, size, warn })),
  open: S.sig.filter(x => x.st === 'open').sort((a, b) => b.r - a.r).slice(0, 200).map(({ d, sym, s, fill, fillDate, stop, target, now, r, held, size, warn }) => ({ d, sym, s, fill, fillDate, stop, target, now, r, held, size, warn })),
  closed: S.sig.filter(x => x.st === 'closed').sort((a, b) => (b.exitDate > a.exitDate ? 1 : -1)).slice(0, 150).map(({ d, sym, s, fill, exit, exitDate, why, r, held, size, warn }) => ({ d, sym, s, fill, exit, exitDate, why, r, held, size, warn })),
  monthly: (() => { const m = {}; for (const x of S.sig.filter(x => x.st === 'closed' && x.s !== '__dip')) { const w = x.exitDate.slice(0, 7); (m[w] ||= []).push(x.r); } return Object.entries(m).sort().map(([k, r]) => [k, r.length, +(r.reduce((a, b) => a + b, 0) / r.length).toFixed(3)]); })(),
};
if (isNewDay) S.scanned = scanned;
if (alertsFile) {
  let momentum = null;
  try {
    const m = JSON.parse(readFileSync(momentumFile, 'utf8')), r = (m.rebalances || [])[0];
    if (r && r.tradedOn === today) momentum = { date: today, portfolios: m.portfolios.map(p => ({ id: p.id, name: p.name, in: p.trades.filter(t => t.d === today && t.side === 'BUY').map(t => t.sym), out: p.trades.filter(t => t.d === today && t.side === 'SELL').map(t => t.sym) })) };
  } catch (e) { /* no momentum file */ }
  const nonce = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  writeFileSync(alertsFile, JSON.stringify({ asOf: today, made: new Date().toISOString(), nonce, fresh: isNewDay, names: NAMES, ...EV, momentum }));
  console.log('alerts file', Object.keys(EV.signals).length, 'shares with signals,', EV.buy.length, 'Buy calls,', Object.keys(EV.warn).length, 'warnings, momentum', momentum ? 'rebalanced' : 'no change');
}
writeFileSync(stateFile, JSON.stringify(S));
writeFileSync(outFile, JSON.stringify(out));
console.log('signals', S.sig.length, 'all', JSON.stringify(out.all), 'buy', JSON.stringify(out.byStrategy.__buy));

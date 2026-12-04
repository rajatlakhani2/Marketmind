// Replays one stock's daily history through (1) the app's real engine, exactly like assets/js/backtest.js
// replaySwing (KS-001 zones + all library strategies + All-Strategy Verdict + demand bounce + Combined system),
// and (2) the research entries A–D from research/strategies.mjs with their trailing exits.
// Every signal becomes a simulated trade: next-bar fill, stop checked before target, costs 0.25% round trip.
// Each trade also carries the stock's liquidity (average daily traded value) at signal time, so results can be
// split into tradeable and untradeable stocks later.
import { loadApp } from './appctx.mjs';

const app = loadApp();
const { MarketData, KS001, Conditions, MarketMindLibrary, Consensus, MindGuru } = app;
const STRATS = MarketMindLibrary.STRATEGIES.filter(s => Consensus.LEVELS[s.id]);
const check = (c, d) => Conditions.check(c, d);
const IST = 5.5 * 3600e3;
export const istDate = ms => new Date(ms + IST).toISOString().slice(0, 10);
export const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
const COST = 0.25, ENTRY_BARS = 10, HOLD_BARS = 30;
const STEP = +(process.env.STEP || 1);

// ---------- app engine trade simulation (copy of backtest.js simulate) ----------
function simulate(p, bars, from) {
  const long = p.side !== 'short';
  if (!(long ? p.stop < p.entry && p.entry < p.target : p.target < p.entry && p.entry < p.stop)) return null;
  const near = p.market || Math.abs(p.entry / bars[from - 1].close - 1) < 0.003;
  let fill = null, fi = -1;
  for (let i = from; i <= from + ENTRY_BARS - 1 && i < bars.length; i++) {
    const b = bars[i];
    if (near) { fill = b.open; fi = i; break; }
    if (long ? b.low <= p.entry : b.high >= p.entry) { fill = long ? Math.min(b.open, p.entry) : Math.max(b.open, p.entry); fi = i; break; }
  }
  if (fill == null) return { noEntry: true };
  const risk = Math.abs(fill - p.stop);
  if (!(risk > 0) || (long ? fill <= p.stop : fill >= p.stop)) return null;
  const end = fi + HOLD_BARS;
  let exit = null, ei = end, why = 'time', stop = p.stop, half = null;
  const halfAt = p.partial ? (long ? fill + p.partial * risk : fill - p.partial * risk) : null;
  for (let j = fi; j <= end && j < bars.length; j++) {
    const b = bars[j], open = j === fi ? fill : b.open;
    if (long && halfAt != null && half == null) {
      if (b.low <= stop) { exit = Math.min(open, stop); ei = j; why = 'stop'; break; }
      if (b.high >= halfAt) { half = Math.max(open, halfAt); stop = fill; if (b.high >= p.target) { exit = Math.max(open, p.target); ei = j; why = 'target'; break; } continue; }
      continue;
    }
    if (long) {
      if (b.low <= stop) { exit = Math.min(open, stop); ei = j; why = half != null ? 'breakeven' : 'stop'; break; }
      if (b.high >= p.target) { exit = Math.max(open, p.target); ei = j; why = 'target'; break; }
    } else {
      if (b.high >= p.stop) { exit = Math.max(open, p.stop); ei = j; why = 'stop'; break; }
      if (b.low <= p.target) { exit = Math.min(open, p.target); ei = j; why = 'target'; break; }
    }
  }
  if (ei >= bars.length) ei = bars.length - 1;
  if (exit == null) { if (end >= bars.length) return { open: true }; exit = bars[ei].close; }
  for (let j = Math.max(1, from - 1); j <= ei; j++) if (Math.abs(bars[j].open / bars[j - 1].close - 1) > 0.25) return null;
  const full = (long ? exit - fill : fill - exit) / risk;
  const gross = half != null ? 0.5 * (half - fill) / risk + 0.5 * full : full;
  return { r: gross - (COST / 100) * fill / risk, ret: (long ? exit / fill - 1 : fill / exit - 1) - COST / 100, why, fi, ei };
}

// ---------- research entries with trailing exits (from research/strategies.mjs) ----------
function trail(b, i, stop0, ex) {
  const f = i + 1; if (f >= b.length) return null;
  const fill = b[f].open, risk = fill - stop0; if (!(risk > 0) || risk / fill > 0.15) return null;
  let stop = stop0, hh = fill, armed = false, exitP = null, ei = f + ex.hold, why = 'time';
  if (ei >= b.length) return { open: true };
  for (let j = f; j <= f + ex.hold; j++) {
    const x = b[j], open = j === f ? fill : x.open;
    if (j > f) {
      if (ex.trail === 'lo10' && armed && b[j].lo10 != null) stop = Math.max(stop, b[j].lo10);
      else if (armed && ex.k) stop = Math.max(stop, hh - ex.k * b[f].atr);
    }
    if (x.low <= stop) { exitP = Math.min(open, stop); ei = j; why = armed ? 'trail' : 'stop'; break; }
    if (ex.target && x.high >= fill + ex.target * risk) { exitP = Math.max(open, fill + ex.target * risk); ei = j; why = 'target'; break; }
    if (ex.exitAbove5 && j > f && x.close > (b[j].s5 ?? Infinity)) { exitP = x.close; ei = j; why = 'exit'; break; }
    hh = Math.max(hh, x.high);
    if (!armed && x.high >= fill + risk) armed = true;
  }
  if (exitP == null) exitP = b[ei].close;
  for (let j = Math.max(1, f - 1); j <= ei; j++) if (Math.abs(b[j].open / b[j - 1].close - 1) > 0.25) return null;
  return { r: (exitP - fill) / risk - (COST / 100) * fill / risk, ret: exitP / fill - 1 - COST / 100, why, fi: f, ei };
}

// Rolling indicators in O(n)
function prep(b) {
  const n = b.length, c = b.map(x => x.close);
  const smaArr = k => { const o = new Array(n).fill(null); let s = 0; for (let i = 0; i < n; i++) { s += c[i]; if (i >= k) s -= c[i - k]; if (i >= k - 1) o[i] = s / k; } return o; };
  const rollMax = (arr, k) => { const o = new Array(n).fill(null), dq = []; for (let i = 0; i < n; i++) { if (i >= k) o[i] = arr[dq[0]]; while (dq.length && arr[dq[dq.length - 1]] <= arr[i]) dq.pop(); dq.push(i); if (dq[0] <= i - k) dq.shift(); } return o; }; // max of previous k (excl. i)
  const rollMin = (arr, k) => rollMax(arr.map(x => -x), k).map(x => x == null ? null : -x);
  const s5 = smaArr(5), s20 = smaArr(20), s50 = smaArr(50), s150 = smaArr(150), s200 = smaArr(200);
  const hi252 = rollMax(c, 252), lo252 = rollMin(c, 252), hi20 = rollMax(b.map(x => x.high), 20), lo20 = rollMin(b.map(x => x.low), 20), lo10 = rollMin(b.map(x => x.low), 10);
  const atr = new Array(n).fill(null); let a = null;
  for (let i = 1; i < n; i++) { const tr = Math.max(b[i].high - b[i].low, Math.abs(b[i].high - c[i - 1]), Math.abs(b[i].low - c[i - 1])); a = a == null ? tr : (a * 13 + tr) / 14; if (i >= 14) atr[i] = a; }
  const rsi2 = new Array(n).fill(null); let g = 0, l = 0;
  for (let i = 1; i < n; i++) { const d = c[i] - c[i - 1]; g = (g + Math.max(d, 0)) / 2; l = (l + Math.max(-d, 0)) / 2; if (i > 3) rsi2[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  const v = b.map(x => x.volume || 0), val = b.map(x => (x.volume || 0) * x.close);
  const v50 = new Array(n).fill(null), val20 = new Array(n).fill(null); let sv = 0, sval = 0;
  for (let i = 0; i < n; i++) { if (i >= 50) { v50[i] = sv / 50; sv -= v[i - 50]; } sv += v[i]; if (i >= 20) { val20[i] = sval / 20; sval -= val[i - 20]; } sval += val[i]; }
  return b.map((x, i) => Object.assign(x, { s5: s5[i], s20: s20[i], s50: s50[i], s150: s150[i], s200: s200[i], s200ago: i >= 20 ? s200[i - 20] : null,
    atr: atr[i], rsi2: rsi2[i], hi252: hi252[i], lo252: lo252[i], hi20: hi20[i], lo20: lo20[i], lo10: lo10[i], v50: v50[i], val20: val20[i] }));
}
const IDEAS = {
  R_A_52wk_breakout_vol: [(b, i) => { const x = b[i]; return x.hi252 && x.close > x.hi252 && x.v50 && x.volume > 1.5 * x.v50 && x.s50 > x.s200 ? x.close - 2 * x.atr : null; }, { k: 3, hold: 60 }],
  R_B_tight_range_breakout: [(b, i) => { const x = b[i]; if (!x.hi20 || !x.s200) return null; const rg = (x.hi20 - x.lo20) / x.close; return rg < 0.08 && x.close > x.hi20 && x.close > x.s50 && x.s50 > x.s200 && x.volume > 1.3 * (x.v50 || Infinity) ? Math.max(x.lo20, x.close - 2.5 * x.atr) : null; }, { trail: 'lo10', hold: 60 }],
  R_C_trend_template_20d_high: [(b, i) => { const x = b[i]; return x.s200 && x.s150 && x.close > x.s150 && x.s150 > x.s200 && x.s200 > x.s200ago && x.s50 > x.s150 && x.lo252 && x.close > 1.3 * x.lo252 && x.close > 0.75 * x.hi252 && x.hi20 && x.close > x.hi20 ? x.close - 2 * x.atr : null; }, { trail: 'lo10', hold: 60 }],
  R_D_rsi2_pullback: [(b, i) => { const x = b[i]; return x.s200 && x.close > x.s200 && x.s50 > x.s200 && x.rsi2 != null && x.rsi2 < 10 ? x.close - 2.5 * x.atr : null; }, { exitAbove5: true, hold: 10 }],
};

// ---------- replay one stock ----------
// bars: [{time(ms), open, high, low, close, volume}] oldest first. mkt(day) -> NIFTY above 200-day?
export function replay(sym, bars, mkt, opts = {}) {
  const out = [];
  const n = bars.length; if (n < 300) return out;
  prep(bars);
  const push = (s, t, tr, side, signalIdx) => {
    const d = istDate(bars[signalIdx].time);
    out.push({ s, sym, side, d, fy: fyOf(d), r: +tr.r.toFixed(3), ret: +tr.ret.toFixed(4), why: tr.why, days: tr.ei - tr.fi, ed: istDate(bars[tr.ei].time),
      liq: bars[signalIdx].val20 != null ? +(bars[signalIdx].val20 / 1e7).toFixed(2) : null, px: +bars[signalIdx].close.toFixed(2), up: mkt(d) ? 1 : 0 });
  };
  // (2) research entries: every bar, one open trade per idea
  const busyR = {};
  for (let i = 260; i < n - 1; i++) for (const [id, [fn, ex]] of Object.entries(IDEAS)) {
    if ((busyR[id] ?? -1) >= i) continue;
    const stop = fn(bars, i); if (stop == null || !(stop < bars[i].close)) continue;
    const tr = trail(bars, i, stop, ex); if (!tr || tr.open) continue;
    busyR[id] = tr.ei; push(id, i, tr, 'long', i);
  }
  if (opts.researchOnly) return out;
  // (1) the app's own engine, exactly as Back-test → Swing does
  const daily = bars, weeklyAll = MarketData.aggregateByPeriod(daily, 'week'), monthlyAll = MarketData.aggregateByPeriod(daily, 'month');
  const busy = new Map(); let wi = 0, mi = 0;
  for (let t = 260; t <= n - 2; t += STEP) {
    const T = daily[t].time;
    while (wi < weeklyAll.length && weeklyAll[wi].time <= T) wi++;
    while (mi < monthlyAll.length && monthlyAll[mi].time <= T) mi++;
    const weekly = weeklyAll.slice(0, Math.max(0, wi - 1)), monthly = monthlyAll.slice(0, Math.max(0, mi - 1));
    if (weekly.length < 25 || monthly.length < 12) continue;
    const window = daily.slice(Math.max(0, t - 399), t + 1);
    const md = MarketData.buildMarketData({ symbol: sym, timeframe: '1d', candles: window, meta: null, source: 'History' });
    const ks = KS001.analyze({ price: md.price, ltf: { tf: '1d', candles: window }, itf: { tf: '1w', candles: weekly.slice(-200) }, htf: { tf: '1mo', candles: monthly.slice(-120) } });
    const day = istDate(T), up = mkt(day);
    const cs = Consensus.run({ md, ks, strategies: STRATS, check, market: up });
    const plans = MindGuru.projections(cs, md, ks, day);
    const bb = demandBounce(ks, window); if (bb) plans.push(bb);
    plans.push(...comboPlans(cs, md, window, up));
    for (const p of plans) {
      if ((busy.get(p.strategyId) ?? -1) >= t) continue;
      const tr = simulate(p, daily, t + 1);
      if (!tr || tr.noEntry || tr.open) continue;
      busy.set(p.strategyId, tr.ei);
      push(p.strategyId, t, tr, p.side, t);
    }
  }
  return out;
}

function demandBounce(ks, candles) {
  const n = candles.length, c = candles[n - 1];
  if (c.close <= c.open || ks.trends.htf.trend === 'Bearish') return null;
  const recent = candles.slice(-4, -1);
  for (const z of ks.zones) {
    if (z.side !== 'demand' || z.tests > 1 || z.violated) continue;
    const dipped = recent.some(b => b.low <= z.proximal * 1.002 && b.low >= z.distal * 0.997);
    if (!dipped || c.close <= z.proximal) continue;
    const stop = Math.min(z.stop, ...recent.map(b => b.low)) * 0.999;
    if (stop >= c.close) continue;
    return { strategyId: '__ks_bounce', side: 'long', entry: c.close, stop, target: c.close + 2 * (c.close - stop), market: true };
  }
  return null;
}
const PROVEN = ['lib_s_golden_cross', 'lib_s_supertrend_flip'];
function comboPlans(cs, md, candles, niftyUp) {
  if (!niftyUp || md.ma200 == null || !(md.price > md.ma200)) return [];
  const hit = cs.results.find(r => PROVEN.includes(r.id) && r.status === 'Active' && r.plan && r.plan.side === 'long');
  if (!hit) return [];
  const a = Consensus.atr(candles); if (!(a > 0)) return [];
  const entry = md.price, stop = entry - 2 * a, R = entry - stop;
  return [{ strategyId: '__combo', side: 'long', entry, stop, target: entry + 3 * R, partial: 1, market: true }];
}
export const STRATEGY_NAMES = Object.fromEntries([...STRATS.map(s => [s.id, app.Plain ? app.Plain.name(s.id, s.name) : s.name]),
  ['__verdict', 'All-Strategy Verdict'], ['__ks_bounce', 'Demand zone + bounce'], ['__combo', 'Combined Proven system'],
  ['R_A_52wk_breakout_vol', '52-week-high breakout on volume'], ['R_B_tight_range_breakout', 'Tight range breakout'],
  ['R_C_trend_template_20d_high', 'Trend template + 20-day high'], ['R_D_rsi2_pullback', 'Pullback in uptrend (RSI-2)']]);

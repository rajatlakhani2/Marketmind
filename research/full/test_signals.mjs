// Tests two new kinds of information on every NSE share with ~10 years of prices:
//   DELIVERY %  — share of traded volume actually taken into demat (NSE MTO files)
//   PROMOTER BUYING — promoters / promoter group buying their own shares in the market (SEBI PIT disclosures)
// Four checks, all on tradeable stocks only (price ₹20+, ₹1 cr+ traded a day), split into training years
// (FY 17-18 to 22-23) and untouched test years (FY 23-24 on):
//   1. Event study: what the share did vs NIFTY over the next 5 / 20 / 60 days after each kind of day / event
//   2. As stand-alone strategies, with the same exits as the research entries (2 ATR stop, trail under 10-day low)
//   3. As a filter on the existing strategies' trades (from the full-market run): do trades taken with high
//      delivery, or after promoter buying, do better than the rest?
//   4. Promoter selling, as a warning sign
// No look-ahead: delivery is known at that day's close; a disclosure counts from the next trading day's open.
// Usage: node test_signals.mjs <dir with data-*.json.gz> <dir with trades-*.json.gz> <deliv.json.gz> <pit.json.gz> <nifty.json> [out-dir]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const [dataDir, tradeDir, delivFile, pitFile, niftyFile, outDir = '.'] = process.argv.slice(2);
const TEST_FROM = '2023-24';
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
const istDate = sec => new Date(sec * 1000 + 19800e3).toISOString().slice(0, 10);
const per = k => k >= TEST_FROM ? 'test' : 'train';

// ---------- load delivery (by symbol) and insider disclosures ----------
const delivByDay = JSON.parse(gunzipSync(readFileSync(delivFile)));
const deliv = new Map();   // sym -> Map(date -> [traded, deliverable])
for (const [d, rows] of Object.entries(delivByDay)) for (const [s, v] of Object.entries(rows)) { if (!deliv.has(s)) deliv.set(s, new Map()); deliv.get(s).set(d, v); }
const pitAll = JSON.parse(gunzipSync(readFileSync(pitFile)));
const isPromoter = r => /promoter/i.test(r.cat || '');
const isInsider = r => /director|kmp|key managerial|designated/i.test(r.cat || '');
const isMarket = r => /market/i.test(r.mode || '') && !/off|inter|gift|esop|pref|rights|bonus|allot|conver|pledge|invoc|revoc/i.test(r.mode || '');
const isEquity = r => !r.sec || /equity/i.test(r.sec);
const isBuy = r => /^buy|acqui|purchase/i.test(r.type || ''), isSell = r => /^sell|dispos/i.test(r.type || '');
const events = new Map(); // sym -> [{d (disclosed), kind, val}]
for (const r of pitAll) {
  if (!r.sym || !r.disclosed || !isMarket(r) || !isEquity(r) || !(r.val > 0)) continue;
  const who = isPromoter(r) ? 'promoter' : isInsider(r) ? 'insider' : null; if (!who) continue;
  const side = isBuy(r) ? 'buy' : isSell(r) ? 'sell' : null; if (!side) continue;
  if (!events.has(r.sym)) events.set(r.sym, []);
  events.get(r.sym).push({ d: r.disclosed, kind: `${who}-${side}`, val: r.val });
}
// NIFTY closes by date, for returns relative to the market
const niftyRaw = JSON.parse(readFileSync(niftyFile, 'utf8'));
const niftyClose = new Map(niftyRaw.map(([d, c]) => [d, c]));
const niftyDates = niftyRaw.map(x => x[0]);
const niftyIdx = new Map(niftyDates.map((d, i) => [d, i]));

// ---------- running statistics ----------
const bins = {};
function add(name, key, val) {
  const b = (bins[name] = bins[name] || {}); const s = (b[key] = b[key] || { n: 0, sum: 0, pos: 0, sq: 0 });
  s.n++; s.sum += val; s.sq += val * val; if (val > 0) s.pos++;
}
const H = [5, 20, 60];
function excess(st, i, h) {   // buy next open, sell close h days later, minus NIFTY over the same days
  const a = i + 1, b = i + h; if (b >= st.c.length) return null;
  const da = st.d[a], db = st.d[b]; const na = niftyIdx.get(da), nb = niftyIdx.get(db);
  if (na == null || nb == null || na === 0) return null;
  const r = st.c[b] / st.o[a] - 1, n = niftyClose.get(db) / niftyClose.get(niftyDates[na - 1]) - 1;
  if (!isFinite(r) || Math.abs(r) > 3) return null;
  return (r - n) * 100;
}
// research-style exit: stop at 2 ATR, after +1R trail under the 10-day low, max 60 days; returns R after 0.25% costs
function trailR(st, i) {
  const f = i + 1; if (f + 60 >= st.c.length) return null;
  const fill = st.o[f], stop0 = fill - 2 * st.atr[i]; const risk = fill - stop0; if (!(risk > 0) || risk / fill > 0.15 || risk / fill < 0.005) return null;
  let stop = stop0, armed = false, exit = null, ei = f + 60;
  for (let j = f; j <= f + 60; j++) {
    if (j > f && armed && st.lo10[j] != null) stop = Math.max(stop, st.lo10[j]);
    const open = j === f ? fill : st.o[j];
    if (st.l[j] <= stop) { exit = Math.min(open, stop); ei = j; break; }
    if (!armed && st.h[j] >= fill + risk) armed = true;
  }
  if (exit == null) exit = st.c[ei];
  for (let j = f; j <= ei; j++) if (Math.abs(st.o[j] / st.c[j - 1] - 1) > 0.25) return null;   // unadjusted split / bonus
  return (exit - fill) / risk - 0.0025 * fill / risk;
}
const decile = (x, cuts) => { let k = 0; while (k < cuts.length && x > cuts[k]) k++; return k; };
const DP_CUTS = [20, 30, 40, 50, 60, 70];                 // delivery % of volume today
const SURGE_CUTS = [0.5, 1, 1.5, 2, 3, 5];               // deliverable qty vs its 20-day average

// ---------- existing strategies' trades (long, tradeable, NSE), loaded first so only their dates are kept ----------
const TR = [];
for (const f of readdirSync(tradeDir).filter(f => /^trades-\d+\.json\.gz$/.test(f))) {
  for (const t of JSON.parse(gunzipSync(readFileSync(join(tradeDir, f))))) {
    if (t.ex !== 'NSE' && t.ex !== 'NSE-SME') continue;
    if (!(t.liq >= 1 && t.px >= 20) || t.side === 'short') continue;
    if (t.r !== 0) { const rf = Math.abs(t.ret / t.r); if (rf < 0.005 || rf > 0.15 || Math.abs(t.r) > 15) continue; }
    TR.push({ s: t.s, k: `${t.sym}|${t.d}`, fy: t.fy, r: t.r });
  }
}
const need = new Set(TR.map(t => t.k));
console.log('strategy trades for overlay:', TR.length);

// ---------- per stock ----------
const tradeKey = new Map();  // `${sym}|${date}` -> { dp, dpRel, surge, promoBuy90, promoSell90 } for the overlay
let stocksSeen = 0, withDeliv = 0, withPit = 0;
for (const f of readdirSync(dataDir).filter(f => /^data-\d+\.json\.gz$/.test(f)).sort()) {
  const { stocks } = JSON.parse(gunzipSync(readFileSync(join(dataDir, f))));
  for (const s of Object.values(stocks)) {
    if (s.ex !== 'NSE' && s.ex !== 'NSE-SME') continue;
    stocksSeen++;
    const n = s.c.length, st = { o: s.o, h: s.h, l: s.l, c: s.c, d: s.t.map(istDate) };
    // indicators
    st.atr = new Array(n).fill(null); let a = null;
    for (let i = 1; i < n; i++) { const tr = Math.max(s.h[i] - s.l[i], Math.abs(s.h[i] - s.c[i - 1]), Math.abs(s.l[i] - s.c[i - 1])); a = a == null ? tr : (a * 13 + tr) / 14; if (i >= 14) st.atr[i] = a; }
    st.lo10 = s.l.map((_, i) => i >= 10 ? Math.min(...s.l.slice(i - 10, i)) : null);
    const val20 = new Array(n).fill(null); { let sum = 0; for (let i = 0; i < n; i++) { if (i >= 20) { val20[i] = sum / 20; sum -= s.v[i - 20] * s.c[i - 20]; } sum += s.v[i] * s.c[i]; } }
    const sma = k => { const o = new Array(n).fill(null); let sum = 0; for (let i = 0; i < n; i++) { sum += s.c[i]; if (i >= k) sum -= s.c[i - k]; if (i >= k - 1) o[i] = sum / k; } return o; };
    const s50 = sma(50), s200 = sma(200);
    const tradeable = i => s.c[i] >= 20 && val20[i] != null && val20[i] >= 1e7;
    // delivery series aligned to price days
    const dm = deliv.get(s.sym); if (dm) withDeliv++;
    const dq = st.d.map(d => dm && dm.get(d) ? dm.get(d) : null);
    const dpArr = dq.map(x => x && x[0] > 0 ? 100 * x[1] / x[0] : null);
    const ev = (events.get(s.sym) || []).sort((x, y) => x.d.localeCompare(y.d)); if (ev.length) withPit++;
    // ---- 1 & 2: delivery, every day ----
    let lastSig = -1;
    for (let i = 21; i < n - 1; i++) {
      if (dpArr[i] == null || !tradeable(i)) continue;
      let sd = 0, sq = 0, k = 0;
      for (let j = i - 20; j < i; j++) if (dq[j]) { sd += dq[j][1]; sq += dpArr[j]; k++; }
      if (k < 15) continue;
      const surge = dq[i][1] / (sd / k), dpRel = dpArr[i] - sq / k, fy = fyOf(st.d[i]), p = per(fy);
      const green = s.c[i] > s.o[i] && s.c[i] > s.c[i - 1];
      const up = s50[i] != null && s200[i] != null && s.c[i] > s50[i] && s50[i] > s200[i];
      for (const h of H) {
        const x = excess(st, i, h); if (x == null) continue;
        add(`deliv_level_${h}d`, `${p}|${decile(dpArr[i], DP_CUTS)}`, x);
        if (green) add(`deliv_surge_green_${h}d`, `${p}|${decile(surge, SURGE_CUTS)}`, x);
        if (!green && s.c[i] < s.c[i - 1]) add(`deliv_surge_red_${h}d`, `${p}|${decile(surge, SURGE_CUTS)}`, x);
        if (h === 20) add('baseline_20d', p, x);
      }
      // stand-alone strategy: big delivery surge on a strong green day in an uptrend
      const strongClose = (s.c[i] - s.l[i]) / Math.max(1e-9, s.h[i] - s.l[i]) > 0.6;
      if (i > lastSig && green && strongClose && surge >= 3 && dpRel >= 10 && st.atr[i]) {
        const r = trailR(st, i);
        if (r != null && Math.abs(r) <= 15) { add('strat_deliv_surge', `${p}|all`, r); add('strat_deliv_surge', `${p}|${up ? 'uptrend' : 'no-trend'}`, r); add('strat_deliv_surge_fy', fy, r); lastSig = i + 5; }
      }
      const tk = `${s.sym}|${st.d[i]}`; if (need.has(tk)) tradeKey.set(tk, { dp: dpArr[i], dpRel, surge });
    }
    // ---- 1, 2 & 4: promoter / insider events ----
    const byDay = new Map();
    for (const e of ev) { const k = `${e.d}|${e.kind}`; byDay.set(k, (byDay.get(k) || 0) + e.val); }
    for (const [k, val] of byDay) {
      const [d, kind] = k.split('|');
      let i = st.d.findIndex(x => x > d) - 1;   // last trading day on/before the disclosure; entry is next day's open
      if (i < 0) i = -1;
      const iEntry = st.d.findIndex(x => x > d); if (iEntry <= 0 || iEntry >= n - 61) continue;
      const iSig = iEntry - 1; if (!tradeable(iSig)) continue;
      const fy = fyOf(st.d[iSig]), p = per(fy);
      const size = val >= 1e8 ? '₹10 cr+' : val >= 1e7 ? '₹1–10 cr' : val >= 1e6 ? '₹10 lakh–1 cr' : 'under ₹10 lakh';
      // repeat buying: other buys by the same group in the 90 days before
      const prior = ev.filter(e => e.kind === kind && e.d < d && e.d >= new Date(new Date(d).getTime() - 90 * 864e5).toISOString().slice(0, 10)).length;
      for (const h of H) {
        const x = excess(st, iSig, h); if (x == null) continue;
        add(`${kind}_${h}d`, `${p}|${size}`, x); add(`${kind}_${h}d`, `${p}|all`, x);
        add(`${kind}_${h}d`, `${p}|${prior ? 'repeat (bought in last 90 days too)' : 'first in 90 days'}`, x);
        if (h === 60) add(`${kind}_60d_fy`, fy, x);
      }
      if (kind === 'promoter-buy' && val >= 1e6 && st.atr[iSig]) {
        const r = trailR(st, iSig); if (r != null && Math.abs(r) <= 15) { add('strat_promoter_buy', `${p}|all`, r); add('strat_promoter_buy_fy', fy, r); const up = s50[iSig] != null && s.c[iSig] > s50[iSig] && s50[iSig] > s200[iSig]; add('strat_promoter_buy', `${p}|${up ? 'uptrend' : 'no-trend'}`, r); }
      }
    }
    // overlay keys: promoter buys / sells in the 90 days up to each date (only disclosures before that date)
    const pb = ev.filter(e => e.kind === 'promoter-buy'), ps = ev.filter(e => e.kind === 'promoter-sell');
    if (pb.length || ps.length) for (let i = 0; i < n; i++) {
      if (!need.has(`${s.sym}|${st.d[i]}`)) continue;
      const d = st.d[i], from = new Date(new Date(d).getTime() - 90 * 864e5).toISOString().slice(0, 10);
      const b = pb.some(e => e.d < d && e.d >= from), sl = ps.some(e => e.d < d && e.d >= from);
      if (b || sl) { const k = `${s.sym}|${d}`; const o = tradeKey.get(k) || {}; o.pb = b; o.ps = sl; tradeKey.set(k, o); }
    }
  }
  process.stdout.write(`${f} done (${stocksSeen} NSE stocks)\n`);
}

// ---------- 3: overlay on the existing strategies' trades ----------
const NAMES = JSON.parse(readFileSync(join(tradeDir, 'results.json'), 'utf8')).rows.reduce((m, r) => (m[r.id] = r.name, m), {});
for (const t of TR) {
  const k = tradeKey.get(t.k) || {}, p = per(t.fy);
  add(`ov_all`, `${t.s}|${p}|all`, t.r);
  if (k.dp != null) {
    add('ov_dp', `${t.s}|${p}|${k.dpRel >= 10 ? 'delivery well above normal' : k.dpRel <= -10 ? 'delivery well below normal' : 'delivery normal'}`, t.r);
    add('ov_surge', `${t.s}|${p}|${k.surge >= 2 ? 'delivery qty 2x+ normal' : 'delivery qty under 2x'}`, t.r);
  }
  add('ov_promoter', `${t.s}|${p}|${k.pb ? 'promoter bought in last 90 days' : k.ps ? 'promoter sold in last 90 days' : 'no promoter trade'}`, t.r);
}

// ---------- write ----------
const fin = s => ({ n: s.n, avg: +(s.sum / s.n).toFixed(3), win: +(s.pos / s.n).toFixed(3), se: +(Math.sqrt(Math.max(0, s.sq / s.n - (s.sum / s.n) ** 2) / s.n)).toFixed(3) });
const out = Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).sort().map(([kk, s]) => [kk, fin(s)]))]));
const cover = { nseStocks: stocksSeen, withDelivery: withDeliv, withInsiderEvents: withPit, delivDays: Object.keys(delivByDay).length, pitRows: pitAll.length, names: NAMES };
writeFileSync(join(outDir, 'signals.json'), JSON.stringify({ at: new Date().toISOString(), cover, bins: out }, null, 1));
console.log(JSON.stringify(cover).slice(0, 300));
for (const k of Object.keys(out).filter(k => !k.startsWith('ov_'))) { console.log('\n==', k); for (const [kk, s] of Object.entries(out[k])) console.log(kk.padEnd(48), s.n, s.avg, 'win', s.win, '±', s.se); }

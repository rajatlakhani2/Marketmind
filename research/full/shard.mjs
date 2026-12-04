// One slice of the full-market test: download ~10 years of daily prices for every K-th stock of universe.json,
// then replay each through the app's engine and the research entries (replay.mjs) on all CPU cores.
// Usage: node research/full/shard.mjs <K> <N>     → data-K.json.gz, trades-K.json.gz, meta-K.json
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';

if (!isMainThread) {
  const { replay } = await import('./replay.mjs');
  const mk = new Map(workerData.mkt); const mkt = d => mk.get(d) ?? true;
  parentPort.on('message', ({ sym, bars }) => {
    let trades = [], err = null;
    try { trades = replay(sym, bars, mkt); } catch (e) { err = e.message; }
    parentPort.postMessage({ sym, trades, err });
  });
} else {
  const [K, N] = process.argv.slice(2).map(Number);
  const all = JSON.parse(readFileSync('universe.json', 'utf8'));
  const mine = all.filter((_, i) => i % N === K);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function yahoo(y) {
    for (let a = 0; a < 4; a++) {
      try {
        if (process.env.YDIR) { const { gunzipSync } = await import('node:zlib'); const fp = `${process.env.YDIR}/${y.replace(/[^A-Za-z0-9&.-]/g, '_')}.json.gz`; const { existsSync } = await import('node:fs'); if (!existsSync(fp)) return null; globalThis.__r = { status: 200, json: async () => JSON.parse(gunzipSync(readFileSync(fp))) }; }
        const r = process.env.YDIR ? globalThis.__r : await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=10y&interval=1d&includePrePost=false`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (r.status === 404) return null;
        if (r.status === 429 || r.status >= 500) { await sleep(3000 * (a + 1)); continue; }
        const j = await r.json(); const res = j?.chart?.result?.[0]; if (!res || !res.timestamp) return null;
        const q = res.indicators.quote[0], bars = [];
        res.timestamp.forEach((t, i) => { const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i]; if ([o, h, l, c].every(v => v != null && isFinite(v) && v > 0)) bars.push({ time: t * 1000, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: q.volume[i] || 0 }); });
        return bars;
      } catch { await sleep(2000); }
    }
    return null;
  }
  // NIFTY 50 above its 200-day average (the market filter the app uses)
  const nifty = await yahoo('^NSEI'); if (!nifty) throw new Error('NIFTY download failed');
  const mkt = []; { let s = 0; const q = []; for (const c of nifty) { q.push(c.close); s += c.close; if (q.length > 200) s -= q.shift(); mkt.push([new Date(c.time + 19800e3).toISOString().slice(0, 10), q.length === 200 ? c.close > s / 200 : true]); } }

  // download, 4 at a time
  const data = {}, meta = { shard: K, of: N, stocks: mine.length, got: 0, short: 0, missing: [], errors: [] };
  let idx = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (idx < mine.length) {
      const s = mine[idx++];
      let bars = await yahoo(s.y); if ((!bars || bars.length < 60) && s.y2) bars = await yahoo(s.y2);
      if (!bars) { meta.missing.push(s.y); continue; }
      if (bars.length < 300) { meta.short++; continue; }   // under ~14 months of history: too short to test
      data[s.y] = { ...s, bars }; meta.got++;
      await sleep(150);
    }
  }));
  console.log(`shard ${K}/${N}: ${meta.got} with data, ${meta.short} too short, ${meta.missing.length} missing of ${mine.length}`);
  const compact = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, { sym: v.sym, ex: v.ex, name: v.name, isin: v.isin,
    t: v.bars.map(b => b.time / 1000), o: v.bars.map(b => +b.open.toFixed(2)), h: v.bars.map(b => +b.high.toFixed(2)), l: v.bars.map(b => +b.low.toFixed(2)), c: v.bars.map(b => +b.close.toFixed(2)), v: v.bars.map(b => b.volume) }]));
  writeFileSync(`data-${K}.json.gz`, gzipSync(JSON.stringify({ nifty: mkt, stocks: compact })));

  // replay on every core
  const queue = Object.values(data), trades = [], t0 = Date.now();
  const nW = Math.max(1, cpus().length);
  await Promise.all(Array.from({ length: nW }, () => new Promise(resolve => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { mkt } });
    const next = () => { const s = queue.shift(); if (!s) { w.terminate(); resolve(); return; } w.postMessage({ sym: s.y, bars: s.bars }); };
    w.on('message', ({ sym, trades: tr, err }) => {
      const s = data[sym];
      if (err) meta.errors.push(`${sym}: ${err}`);
      for (const t of tr) trades.push({ ...t, sym: s.sym, ex: s.ex });
      next();
    });
    w.on('error', e => { meta.errors.push(String(e)); resolve(); });
    next();
  })));
  meta.trades = trades.length; meta.seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(`trades-${K}.json.gz`, gzipSync(JSON.stringify(trades)));
  writeFileSync(`meta-${K}.json`, JSON.stringify(meta));
  console.log(`shard ${K}: ${trades.length} trades in ${meta.seconds}s, ${meta.errors.length} errors`);
}

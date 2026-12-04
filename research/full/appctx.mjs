// Loads MarketMind's own analysis code (assets/js) into a headless context, so research replays the exact
// engine the app uses: KS-001 zones, every library strategy, Consensus verdict, MindGuru projections.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
export function loadApp() {
  const store = new Map();
  const ctx = { console, Math, Date, JSON, isFinite, isNaN, parseFloat, parseInt, Number, String, Array, Object, Map, Set, Promise, Symbol, Error, RegExp, Intl,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    fetch: async () => { throw new Error('offline'); },
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }), documentElement: { dataset: {} }, body: null, readyState: 'loading' },
    navigator: { onLine: false }, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['marketdata.js', 'ks001.js', 'conditions.js', 'library.js', 'plain.js', 'tiers.js', 'consensus.js', 'mindguru.js'])
    vm.runInContext(readFileSync(join(here, '../../assets/js', f), 'utf8'), ctx, { filename: f });
  return ctx;
}

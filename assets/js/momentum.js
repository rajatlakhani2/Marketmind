// MarketMind AI — "Momentum top 30": a PAPER portfolio that follows the monthly momentum-rotation rules from the
// full-market test (research-full branch, momentum.json, 28 Dec 2026). No orders are placed. The numbers come from
// data/momentum-live.json, written every weekday evening by .github/workflows/momentum-live.yml from NSE's daily file.
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = v => '₹' + Math.round(v).toLocaleString('en-IN');
  const lakh = v => '₹' + (v / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' lakh';
  const pct = (v, d = 1) => v == null || !isFinite(v) ? '—' : `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${v.toFixed(d)}%</span>`;
  const dt = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

  // 10-year full-market test, Jan 2017 – Dec 2026, 0.25% cost each way (yearly growth % · worst fall % · earlier FY17–23 · recent FY24 on)
  const TEST = [
    ['Momentum top 30 (always invested)', 21.1, 42.5, 12.5, 36.8],
    ['Momentum top 30 with safety switch', 17.9, 39.2, 8.0, 36.4],
    ['Calm momentum top 30 (steadier half only)', 17.7, 34.0, 15.1, 22.3],
    ['NIFTY 50', 11.8, 38.4, 12.5, 10.8],
  ];
  const T = { pf: 'always', tab: 'hold' };
  const LABEL = { always: 'Always invested', safety: 'With safety switch', calm: 'Calm momentum' };
  let DATA = null, LOADED = 0;

  async function load(force) {
    if (DATA && !force && Date.now() - LOADED < 10 * 60e3) return DATA;
    const r = await fetch('data/momentum-live.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    DATA = await r.json(); LOADED = Date.now(); return DATA;
  }

  function chart(series) {   // series: [{name, cls, pts:[[d, v]]}]
    const all = series.flatMap(s => s.pts.map(p => p[1]).filter(v => v != null));
    if (all.length < 2) return '<p class="muted small">The chart appears after the first few days of the paper portfolio.</p>';
    const days = [...new Set(series.flatMap(s => s.pts.map(p => p[0])))].sort(), X = new Map(days.map((d, i) => [d, i]));
    const lo = Math.min(...all), hi = Math.max(...all), W = 640, H = 180, pad = 6, span = hi - lo || 1;
    const x = d => pad + (days.length > 1 ? X.get(d) / (days.length - 1) : 0) * (W - 2 * pad), y = v => H - pad - (v - lo) / span * (H - 2 * pad);
    const lines = series.map(s => `<polyline class="${s.cls}" fill="none" points="${s.pts.filter(p => p[1] != null).map(p => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')}"/>`).join('');
    const base = 1e6 >= lo && 1e6 <= hi ? `<line class="mo-base" x1="0" x2="${W}" y1="${y(1e6)}" y2="${y(1e6)}"/>` : '';
    return `<svg class="mo-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Value of the paper portfolios and NIFTY over time">${base}${lines}</svg>
      <div class="mo-keys">${series.map(s => `<span><i class="${s.cls}"></i>${esc(s.name)}</span>`).join('')}<span class="muted">${dt(days[0])} → ${dt(days.at(-1))}</span></div>`;
  }

  function render(el) {
    el.innerHTML = '<p class="muted">Loading the paper portfolio…</p>';
    load().then(d => draw(el, d)).catch(() => draw(el, null));
  }

  function draw(el, d) {
    const intro = `<div class="card mo-intro">
      <h3>Momentum top 30 <span class="chip chip-setup">Paper only · no real money</span></h3>
      <p>Every month this picks the <b>30 strongest NSE shares</b> of the last 6 and 12 months, where the rise was steady rather than jumpy. It holds them in equal amounts and swaps them once a month. A share stays as long as it is still in the top 60. That is the rule used by momentum funds and the NSE momentum indices.</p>
      <p>It is <b>not</b> buying anything. It follows the rule with an imaginary <b>₹10 lakh</b> at real NSE prices (0.25% cost each way), so you can see for some months whether it still works today, before deciding anything.</p>
      <div class="fno-tablewrap"><table class="screener-table mo-test"><thead><tr><th>10-year test (2017–2026)</th><th>Yearly growth</th><th>Worst fall</th><th>FY17–FY23</th><th>FY24 on</th></tr></thead>
      <tbody>${TEST.map(r => `<tr><td>${esc(r[0])}</td><td><b>${r[1]}%</b></td><td class="down">−${r[2]}%</td><td>${r[3]}%</td><td>${r[4]}%</td></tr>`).join('')}</tbody></table></div>
      <p><b>Three paper portfolios</b> run side by side: <b>Always invested</b>; <b>With safety switch</b>, which sits in cash while NIFTY is below its 200-day average; and <b>Calm momentum</b>, which picks only among the steadier half of shares. Calm momentum was the steadiest in the test: it beat NIFTY in both the earlier and the recent years, with a smaller worst fall.</p>
      <p class="muted small">Be careful: the gain came mostly after 2023. From 2017 to 2023 it only matched NIFTY, lost money three years in a row (FY18–FY20) and fell 34% in FY23. The test also used only shares listed today, which flatters it a little. Past results are no promise; this is education, not investment advice.</p>
    </div>`;
    if (!d) { el.innerHTML = intro + '<div class="card"><p>The first update arrives after this evening\'s run (weekdays around 8 pm, after NSE publishes the day\'s prices).</p></div>'; return; }

    const pf = d.portfolios.find(p => p.id === T.pf) || d.portfolios[0];
    const started = d.portfolios.some(p => p.started);
    const niftyNow = d.niftyHist && d.niftyHist.length ? d.niftyHist.at(-1)[1] : null;
    const cards = d.portfolios.map(p => {
      const ret = p.started ? (p.value / d.capital - 1) * 100 : null;
      return `<button type="button" class="mo-pf ${p.id === pf.id ? 'active' : ''}" data-pf="${p.id}"><span>${esc(LABEL[p.id] || p.id)}</span><b>${p.started ? lakh(p.value) : lakh(d.capital)}</b><small>${p.started ? pct(ret) + ' since ' + dt(p.started) : 'starts at the next month-end'}${p.started && !p.hold.length ? ' · in cash' : ''}</small></button>`;
    }).join('');
    const niftyCard = started && niftyNow ? `<div class="mo-pf static"><span>NIFTY 50, same ₹10 lakh</span><b>${lakh(niftyNow)}</b><small>${pct((niftyNow / d.capital - 1) * 100)}</small></div>` : '';
    const series = started ? [
      ...d.portfolios.filter(p => p.started).map(p => ({ name: LABEL[p.id] || p.id, cls: 'mo-' + p.id, pts: p.hist })),
      { name: 'NIFTY 50', cls: 'mo-nifty', pts: d.niftyHist || [] },
    ] : [];
    const top = d.top || [], inPf = new Set(pf.hold.map(h => h.sym)), calmSet = new Set(d.calmTop || []);

    const tabs = [['hold', started ? `Holdings (${pf.hold.length})` : 'Holdings'], ['rank', 'Today\'s ranking'], ['trades', 'Trades'], ['log', 'Monthly log']];
    let body = '';
    if (T.tab === 'hold') {
      body = !started ? `<p>The paper portfolios start after the last trading day of this month: the top 30 are ranked at that day's close and "bought" at the next day's open. Until then, see <b>Today's ranking</b> for what it would pick now.</p>`
        : !pf.hold.length ? `<p>This portfolio is in cash: NIFTY was below its 200-day average at the last month-end, so the safety switch stayed out.</p>`
        : `<div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Share</th><th>Since</th><th>Bought at</th><th>Now</th><th>Gain</th><th>Value</th><th>Rank today</th></tr></thead><tbody>
          ${pf.hold.map(h => `<tr data-sym="${esc(h.sym)}"><td><b>${esc(h.sym)}</b></td><td>${dt(h.since)}</td><td>${inr(h.entry)}</td><td>${inr(h.price)}</td><td>${pct(h.ret)}</td><td>${inr(h.value)}</td><td>${h.rank ? (h.rank <= 60 ? h.rank : `<span class="down">${h.rank}</span>`) : '—'}</td></tr>`).join('')}</tbody></table></div>
          <p class="muted small">A share is sold at the next month-end if it drops out of the top 60.${pf.cash > 0 ? ' Cash: ' + inr(pf.cash) + '.' : ''}</p>`;
    } else if (T.tab === 'rank') {
      const row = x => `<tr data-sym="${esc(x.sym)}"${inPf.has(x.sym) ? ' class="sel"' : ''}><td>${x.rank}</td><td><b>${esc(x.sym)}</b>${inPf.has(x.sym) ? ' <small class="muted">held</small>' : ''}${calmSet.has(x.sym) ? ' <small class="chip chip-long" title="Also a Calm momentum pick">calm</small>' : ''}</td><td>${inr(x.price)}</td><td>${pct(x.r6, 0)}</td><td>${pct(x.r12, 0)}</td><td>${x.vol}%</td><td>${x.near}%</td><td>${x.valCr.toLocaleString('en-IN')}</td></tr>`;
      body = `<p class="muted small">Ranked at the close of ${dt(d.asOf)} among ${d.eligible.toLocaleString('en-IN')} eligible NSE shares (₹20+, ₹5 cr+ traded a day, no 40% one-day jump in the last year). ${esc(d.nextRebalance)}</p>
        <div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>#</th><th>Share</th><th>Price</th><th>6 months</th><th>12 months</th><th title="How jumpy the price was over the year (lower is steadier)">Swings</th><th title="Price as % of its 52-week high">Of 52-wk high</th><th>₹ cr traded / day</th></tr></thead>
        <tbody>${top.slice(0, 30).map(row).join('')}</tbody></table></div>
        ${top.length > 30 ? `<details class="mo-more"><summary>Ranks 31–60 (a holding is kept while it stays here)</summary><div class="fno-tablewrap"><table class="screener-table"><tbody>${top.slice(30, 60).map(row).join('')}</tbody></table></div></details>` : ''}
        <p class="muted small">This list is for learning, not a buy list: on its own it does not tell you when to enter, and a momentum share can fall fast. Open a share for its full Stock 360 check.</p>`;
    } else if (T.tab === 'trades') {
      body = pf.trades.length ? `<div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Date</th><th>Share</th><th>Paper trade</th><th>Price</th><th>Result</th></tr></thead><tbody>
        ${pf.trades.map(t => `<tr data-sym="${esc(t.sym)}"><td>${dt(t.d)}</td><td><b>${esc(t.sym)}</b></td><td class="${t.side === 'BUY' ? 'up' : 'down'}">${t.side === 'BUY' ? 'Bought' : 'Sold'}</td><td>${inr(t.px)}</td><td>${t.ret != null ? pct(t.ret) : ''}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted">No paper trades yet.</p>';
    } else {
      body = d.rebalances && d.rebalances.length ? `<div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Ranked on</th><th>Traded on</th><th>Eligible shares</th><th>NIFTY above 200-day?</th><th>Always invested</th><th>Safety switch</th><th>Calm momentum</th></tr></thead><tbody>
        ${d.rebalances.map(r => `<tr><td>${dt(r.rankedOn)}</td><td>${dt(r.tradedOn)}</td><td>${r.eligible}</td><td>${r.niftyAbove200 == null ? '—' : r.niftyAbove200 ? 'yes' : '<span class="down">no</span>'}</td><td>${r.always.n} shares · cost ${inr(r.always.cost)}</td><td>${r.safety.off ? 'cash' : r.safety.n + ' shares · cost ' + inr(r.safety.cost)}</td><td>${r.calm ? r.calm.n + ' shares · cost ' + inr(r.calm.cost) : '—'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted">No month-end yet.</p>';
    }

    el.innerHTML = `${intro}
      <div class="card">
        <div class="mo-pfs">${cards}${niftyCard}</div>
        ${started ? chart(series) : ''}
        <p class="muted small">Prices to ${dt(d.asOf)} · updated ${new Date(d.updated).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · NIFTY ${d.niftyAbove200 == null ? '' : d.niftyAbove200 ? 'is above' : 'is below'} its 200-day average${d.niftyAbove200 === false ? ' (the safety switch would be in cash at a month-end today)' : ''}.</p>
      </div>
      <div class="card">
        <div class="seg mo-tabs">${tabs.map(([k, l]) => `<button type="button" data-tab="${k}" class="${T.tab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        ${T.tab === 'hold' || T.tab === 'trades' ? `<p class="muted small">Showing: <b>${esc(pf.name)}</b></p>` : ''}
        ${body}
      </div>`;
    el.querySelectorAll('[data-pf]').forEach(b => { b.onclick = () => { T.pf = b.dataset.pf; draw(el, d); }; });
    el.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { T.tab = b.dataset.tab; draw(el, d); }; });
    el.querySelectorAll('tr[data-sym]').forEach(tr => { tr.onclick = () => root.Stock && Stock.open(tr.dataset.sym); });
  }

  root.Momentum = { render, load };
})(window);

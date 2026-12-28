// MarketMind AI — "Report card": live PAPER results of the app's own calls (owner's request, 29 Dec 2026).
// Every weekday evening .github/workflows/momentum-live.yml runs research/live/report_card.mjs: the app's engine on
// every NSE company trading ₹1 cr+ a day; each Buy call and each signal of a counted strategy becomes a paper trade
// with the back-test's rules. This page reads data/report-card.json.
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dt = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const inr = v => v == null ? '—' : '₹' + (+v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const rs = r => r == null || !isFinite(r) ? '—' : `<span class="${r > 0 ? 'up' : r < 0 ? 'down' : ''}">${r > 0 ? '+' : r < 0 ? '−' : ''}₹${Math.abs(Math.round(r * 1000)).toLocaleString('en-IN')}</span>`;
  const SIZE = { L: 'Large (₹50 cr+ a day)', M: 'Mid (₹5–50 cr a day)', S: 'Small (₹1–5 cr a day)' };
  const WHY = { target: 'Target hit', stop: 'Stop hit', breakeven: 'Stopped at cost', time: 'Closed after 30 days' };
  const WARN = { gapdown: 'gap-down warning', sellzone: 'sell-zone warning' };
  const MIN_N = 30;
  const T = { tab: 'today' };
  let DATA = null, AT = 0;

  async function load() {
    if (DATA && Date.now() - AT < 10 * 60e3) return DATA;
    const r = await fetch('data/report-card.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    DATA = await r.json(); AT = Date.now(); return DATA;
  }
  function render(el) { el.innerHTML = '<p class="muted">Loading the report card…</p>'; load().then(d => draw(el, d)).catch(() => draw(el, null)); }

  function status(g, expect) {
    if (!g || g.closed < MIN_N) return `<span class="muted">Too early (${g ? g.closed : 0} of ${MIN_N} closed)</span>`;
    if (expect == null) return g.avgR > 0 ? '<span class="up">Making money</span>' : '<span class="down">Losing money</span>';
    return g.avgR >= expect * 0.5 ? '<span class="up">On track with the test</span>' : g.avgR > 0 ? '<span class="chip-setup chip">Below the test, still positive</span>' : '<span class="down">Losing money: review</span>';
  }

  function draw(el, d) {
    const intro = `<div class="card rc-intro">
      <h3>Report card <span class="chip chip-setup">Paper trades · no real money</span></h3>
      <p>Every weekday evening MarketMind checks every NSE company that trades ₹1 crore or more a day, using the same engine as the app. Each time it says <b>Buy</b>, and each signal of the 4 strategies that count in the call (for example <b>Golden Cross</b>), is recorded as a paper trade with the entry, stop-loss and target the app showed. Then it waits and sees what really happened.</p>
      <p>Results are shown as <b>₹ made or lost for every ₹1,000 risked</b> (the loss if the stop is hit), the same yardstick as the 10-year test, so you can compare the two directly. Judge a line only after about ${MIN_N} closed trades; before that it's mostly luck.</p>
      <p class="muted small">Trade rules, as in the test: bought at the next day's open if the entry is at today's price, otherwise only if the price reaches the entry within 10 days. Stop checked before target, closed after 30 trading days if neither is hit, 0.25% costs.</p>
    </div>`;
    if (!d) { el.innerHTML = intro + '<div class="card"><p>The first report arrives after this evening\'s run (weekdays around 8 pm, after NSE publishes the day\'s prices).</p></div>'; return; }
    const N = d.names || {}, nm = id => N[id] || id, B = d.byStrategy.__buy || {};
    const tile = (label, val, sub) => `<div class="rc-tile"><span>${label}</span><b>${val}</b><small>${sub}</small></div>`;
    const winPct = g => g && g.closed ? Math.round(100 * g.wins / g.closed) + '%' : '—';
    const tiles = `<div class="rc-tiles">
      ${tile("App's Buy calls", (B.signals || 0).toLocaleString('en-IN'), `since ${dt(d.started)}`)}
      ${tile('Closed so far', `${B.closed || 0}`, `${B.targets || 0} hit target · ${B.stops || 0} hit stop`)}
      ${tile('Winning trades', winPct(B), B.closed ? `of ${B.closed} closed` : 'none closed yet')}
      ${tile('Average per ₹1,000 risked', B.closed ? rs(B.avgR) : '—', B.open ? `${B.open} still open (now ${rs(B.openAvgR)} each)` : 'closed trades only')}
    </div>`;
    const rows = ['__buy', '__dip', ...(d.counted || [])].map(id => { const g = d.byStrategy[id] || {}, ex = d.expect[id];
      return `<tr><td><b>${esc(nm(id))}</b></td><td>${g.signals || 0}</td><td>${g.waiting || 0} / ${g.open || 0}</td><td>${g.closed || 0}</td><td>${winPct(g)}</td><td>${g.closed ? rs(g.avgR) : '—'}</td><td>${ex != null ? rs(ex) : '<span class="muted">—</span>'}</td><td>${status(g, ex)}</td></tr>`; }).join('');
    const sizeRows = ['L', 'M', 'S'].map(k => { const g = d.bySize[k] || {}; return `<tr><td>${SIZE[k]}</td><td>${g.signals || 0}</td><td>${g.closed || 0}</td><td>${winPct(g)}</td><td>${g.closed ? rs(g.avgR) : '—'}</td></tr>`; }).join('');
    const W = d.byWarn || {}, warnRows = [['No warning', W.none], ['Gap-down or sell-zone warning on the day', W.warned]].map(([l, g]) => `<tr><td>${l}</td><td>${g ? g.signals : 0}</td><td>${g ? g.closed : 0}</td><td>${winPct(g)}</td><td>${g && g.closed ? rs(g.avgR) : '—'}</td></tr>`).join('');

    const tabs = [['today', `New today (${d.today.length})`], ['open', `Open (${d.open.length})`], ['closed', 'Closed']];
    const warnTag = w => (w || []).map(x => ` <small class="chip chip-short">${WARN[x] || x}</small>`).join('');
    let body = '';
    if (T.tab === 'today') body = d.today.length ? `<div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Share</th><th>Call</th><th>Entry</th><th>Stop</th><th>Target</th><th>Size</th></tr></thead><tbody>
      ${d.today.map(x => `<tr data-sym="${esc(x.sym)}"><td><b>${esc(x.sym)}</b>${warnTag(x.warn)}</td><td>${esc(nm(x.s))}</td><td>${inr(x.entry)}${x.market ? ' <small class="muted">next open</small>' : ''}</td><td>${inr(x.stop)}</td><td>${inr(x.target)}</td><td>${x.size}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">Recorded at the close of ${dt(d.asOf)}. A paper record, not a recommendation: open a share for its full Stock 360 check.</p>` : `<p class="muted">No new calls on ${dt(d.asOf)}.</p>`;
    else if (T.tab === 'open') body = d.open.length ? `<div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Share</th><th>Call</th><th>Bought</th><th>At</th><th>Now</th><th>Stop / target</th><th>So far per ₹1,000 risked</th></tr></thead><tbody>
      ${d.open.map(x => `<tr data-sym="${esc(x.sym)}"><td><b>${esc(x.sym)}</b>${warnTag(x.warn)}</td><td>${esc(nm(x.s))}</td><td>${dt(x.fillDate)}</td><td>${inr(x.fill)}</td><td>${inr(x.now)}</td><td>${inr(x.stop)} / ${inr(x.target)}</td><td>${rs(x.r)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No open paper trades yet.</p>';
    else body = d.closed.length ? `<div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Share</th><th>Call</th><th>Bought</th><th>Sold</th><th>How it ended</th><th>Days</th><th>Per ₹1,000 risked</th></tr></thead><tbody>
      ${d.closed.map(x => `<tr data-sym="${esc(x.sym)}"><td><b>${esc(x.sym)}</b>${warnTag(x.warn)}</td><td>${esc(nm(x.s))}</td><td>${inr(x.fill)}</td><td>${inr(x.exit)} <small class="muted">${dt(x.exitDate)}</small></td><td>${WHY[x.why] || x.why}</td><td>${x.held}</td><td>${rs(x.r)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No closed paper trades yet: the first ones close within days to weeks.</p>';

    const months = (d.monthly || []).length ? `<p class="muted small">By month closed: ${d.monthly.map(([m, n, r]) => `${m}: ${n} trades, ${rs(r)}`).join(' · ')}</p>` : '';
    el.innerHTML = `${intro}
      <div class="card">${tiles}
        <p class="muted small">Prices to ${dt(d.asOf)} · ${d.scanned ? d.scanned.toLocaleString('en-IN') + ' shares checked' : ''} ${d.niftyUp == null ? '' : ` · NIFTY ${d.niftyUp ? 'above' : 'below'} its 200-day average`} · updated ${new Date(d.updated).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>${months}</div>
      <div class="card"><h3>By call and strategy</h3>
        <div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Call</th><th>Recorded</th><th>Waiting / open</th><th>Closed</th><th>Winners</th><th>Average per ₹1,000 risked</th><th>10-year test</th><th>Verdict</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="muted small">"Buy on dip" calls count only if the price came down to the buy zone within 10 days. The app's Buy call has no single test figure since the rules changed on 28 Dec 2026, so this report card is its first real test.</p></div>
      <div class="rc-two">
        <div class="card"><h3>By share size</h3><div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>Size</th><th>Recorded</th><th>Closed</th><th>Winners</th><th>Average</th></tr></thead><tbody>${sizeRows}</tbody></table></div><p class="muted small">All calls and signals together.</p></div>
        <div class="card"><h3>Do the warnings help?</h3><div class="fno-tablewrap"><table class="screener-table"><thead><tr><th>App's Buy calls</th><th>Recorded</th><th>Closed</th><th>Winners</th><th>Average</th></tr></thead><tbody>${warnRows}</tbody></table></div><p class="muted small">Stock 360 turns these Buy calls into Wait. Here they are still tracked, to check live that the warning was right.</p></div>
      </div>
      <div class="card"><div class="seg rc-tabs">${tabs.map(([k, l]) => `<button type="button" data-tab="${k}" class="${T.tab === k ? 'active' : ''}">${l}</button>`).join('')}</div>${body}</div>`;
    el.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { T.tab = b.dataset.tab; draw(el, d); }; });
    el.querySelectorAll('tr[data-sym]').forEach(tr => { tr.onclick = () => root.Stock && Stock.open(tr.dataset.sym); });
  }
  root.ReportCard = { render, load };
})(window);

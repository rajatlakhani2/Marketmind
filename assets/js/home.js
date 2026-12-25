// MarketMind AI — Home: full market overview (overview.js), market at a glance, your Watchlist, today's best setups,
// orders waiting for approval, results dates and MindGuru's record. Every block loads on its own.
(function (root) {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 2) => (v == null || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const pct = v => (v == null || !isFinite(v) ? '' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
  const tone = v => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const IST = 5.5 * 3600e3;
  const istNow = () => new Date(Date.now() + IST);
  const istDate = () => istNow().toISOString().slice(0, 10);
  const marketOpen = () => { const d = istNow(), m = d.getUTCHours() * 60 + d.getUTCMinutes(); return d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && m >= 555 && m <= 930; };

  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error((j && j.error) || `HTTP ${r.status}`);
    return j;
  }

  // Price + day change: ICICI live quote first, Yahoo (delayed) as the fallback
  async function yahoo(sym) {
    const j = await getJSON(`api/chart.php?symbol=${encodeURIComponent(sym)}&interval=1d&range=5d`);
    const r = j.chart && j.chart.result && j.chart.result[0];
    const closes = ((r && r.indicators.quote[0].close) || []).filter(v => v != null);
    const ltp = r && r.meta.regularMarketPrice != null ? r.meta.regularMarketPrice : closes[closes.length - 1];
    const prev = closes.length >= 2 ? closes[closes.length - 2] : null;
    return { ltp, changePct: ltp && prev ? (ltp / prev - 1) * 100 : null, delayed: true };
  }
  async function quote(sym) {
    try { const q = await MarketData.getQuote(sym); if (q && q.ltp) return q; } catch { /* fall back */ }
    return yahoo(/^\d{6}$/.test(sym) ? sym + '.BO' : sym + '.NS');
  }

  const INDICES = [['NIFTY 50', '^NSEI'], ['BANK NIFTY', '^NSEBANK'], ['SENSEX', '^BSESN']];

  const card = (id, title, action) => `<section class="home-card" id="${id}"><div class="home-card-head"><h3>${title}</h3>${action || ''}</div><div class="home-card-body"><div class="skeleton"></div><div class="skeleton short"></div></div></section>`;
  const openBtn = (page, label) => `<button type="button" class="link-btn" data-go="${page}">${label} ›</button>`;
  const fill = (id, html) => { const el = document.querySelector(`#${id} .home-card-body`); if (el) el.innerHTML = html; };
  const empty = text => `<p class="home-empty">${text}</p>`;

  // ---------- card layout: order and hidden cards, per user (synced through Account) ----------
  const CARDS = [
    { id: 'home-swing', title: "Today's swing setups", btn: ['ideas', 'All'] },
    { id: 'home-rules', title: 'Passed my rules today', btn: null },
    { id: 'home-money', title: 'My money', btn: ['holdings', 'Holdings'] },
    { id: 'home-risk', title: 'Risk', btn: ['trading', 'Orders'], admin: true },
    { id: 'home-global', title: 'Global cues', btn: null },
    { id: 'home-doctor', title: 'Portfolio doctor', btn: ['holdings', 'Holdings'] },
    { id: 'home-xray', title: 'Portfolio X-ray', btn: ['holdings', 'Holdings'] },
    { id: 'home-goal', title: 'Goal & benchmark', btn: null },
    { id: 'home-cash', title: 'Cash', btn: null },
    { id: 'home-lesson', title: "Today's lesson", btn: ['concepts', 'All concepts'] },
    { id: 'home-watch', title: 'Your Watchlist', btn: ['watchlist', 'Calls'] },
    { id: 'home-opps', title: "Today's best setups", btn: ['opps', 'All'] },
    { id: 'home-orders', title: 'Orders', btn: ['trading', 'Open'], admin: true },
    { id: 'home-events', title: 'Coming up', btn: ['events', 'Calendar'] },
    { id: 'home-mg', title: 'MindGuru record', btn: ['mindguru', 'Details'] },
  ];
  const LKEY = 'marketmind_home_layout';
  const isKundli = () => { try { return JSON.parse(localStorage.getItem('marketmind_layout')) === 'kundli'; } catch { return false; } };
  // Visual (default since Dec 2026): market mood first, then indices, today's ideas, sectors as tiles and the share map
  const isVisual = () => { try { const l = JSON.parse(localStorage.getItem('marketmind_layout')); return !l || l === 'visual'; } catch { return true; } };
  const IDEAS = ['home-swing', 'home-rules'];
  function layout(admin) {
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(LKEY)) || {}; } catch { /* default */ }
    let lay = 'visual'; try { lay = JSON.parse(localStorage.getItem('marketmind_layout')) || 'visual'; } catch { /* default */ }
    const simple = ['home-swing', 'home-rules', 'home-money', 'home-watch'];
    const order = saved.order || [], hidden = new Set(saved.hidden || (lay === 'kundli' ? CARDS.map(c => c.id).filter(id => !simple.includes(id)) : admin ? [] : ['home-mg']));
    return CARDS.filter(c => admin || !c.admin)
      .sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99))
      .map(c => ({ ...c, hidden: hidden.has(c.id) }));
  }
  function saveLayout(list) {
    const v = { order: list.map(c => c.id), hidden: list.filter(c => c.hidden).map(c => c.id) };
    try { localStorage.setItem(LKEY, JSON.stringify(v)); } catch { /* ignore */ }
    if (root.Account) Account.saveSetting(LKEY, v);
  }
  function customize(container, admin) {
    const list = layout(admin);
    const ov = document.getElementById('modal-overlay');
    const draw = () => {
      ov.innerHTML = `<div class="modal"><button class="modal-close" data-x>&times;</button><h3>Customize Home</h3>
        <p class="auth-text">Move cards up or down, or hide the ones you don't use.</p>
        <ul class="cust-list">${list.map((c, i) => `<li><label><input type="checkbox" data-i="${i}" ${c.hidden ? '' : 'checked'}> ${esc(c.title)}</label>
          <span><button class="btn-secondary btn-small" data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button class="btn-secondary btn-small" data-dn="${i}" ${i < list.length - 1 ? '' : 'disabled'}>↓</button></span></li>`).join('')}</ul>
        <button class="btn-primary" data-x>Done</button></div>`;
      ov.querySelectorAll('[data-i]').forEach(x => (x.onchange = () => { list[+x.dataset.i].hidden = !x.checked; }));
      ov.querySelectorAll('[data-up],[data-dn]').forEach(x => (x.onclick = () => { const i = +(x.dataset.up ?? x.dataset.dn), k = x.dataset.up != null ? i - 1 : i + 1; [list[i], list[k]] = [list[k], list[i]]; draw(); }));
      ov.querySelectorAll('[data-x]').forEach(x => (x.onclick = () => { ov.classList.add('hidden'); ov.innerHTML = ''; saveLayout(list); renderPage(container); }));
    };
    ov.classList.remove('hidden');
    draw();
  }

  async function renderPage(container) {
    // one-time move to the new visual Home (Dec 2026); Classic stays available under Settings → Home layout
    try {
      if (!localStorage.getItem('mm_visual_home_v1')) {
        localStorage.setItem('mm_visual_home_v1', '1');
        if (JSON.parse(localStorage.getItem('marketmind_layout')) === 'classic') { localStorage.setItem('marketmind_layout', JSON.stringify('visual')); if (root.Account) Account.saveSetting('marketmind_layout', 'visual'); }
      }
    } catch { /* ignore */ }
    const u = root.Account && Account.user;
    const h = istNow().getUTCHours();
    const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    const name = u ? String(u.displayName || u.username || '').split(' ')[0] : '';
    const open = marketOpen();
    const admin = !!(root.Account && Account.isAdmin);
    const visual = isVisual() && !!root.Overview;
    const cards = layout(admin).filter(c => !c.hidden), cardHtml = c => card(c.id, c.title, c.btn ? openBtn(c.btn[0], c.btn[1]) : '');
    const ideaCards = cards.filter(c => IDEAS.includes(c.id)), otherCards = cards.filter(c => !IDEAS.includes(c.id));
    container.classList.toggle('home-visual', visual);
    container.innerHTML = `
      <div class="home-hello">
        <div><h2>${hello}${name ? ', ' + esc(name) : ''}</h2>
        <p>${istNow().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</p></div>
        <span class="mkt-pill ${open ? 'open' : ''}"><i></i>${open ? 'Market open' : 'Market closed'}</span>
        <span class="mkt-pill src" id="src-pill" hidden></span>
      </div>
      <div class="home-search"><button type="button" class="home-searchbar" data-kdsearch aria-label="Search a stock, F&amp;O or fund"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><span>Search a stock, F&amp;O or fund</span><kbd>/</kbd></button>
        <button type="button" class="home-fundbtn" data-go="fund">Mutual fund</button></div>
      <div id="home-cockpit"></div>
      ${visual ? `<h3 class="home-sec-title">Markets</h3><div id="ovs-tiles"></div>
      ${ideaCards.length ? `<h3 class="home-sec-title">Today's ideas</h3><div class="home-grid home-ideas">${ideaCards.map(cardHtml).join('')}</div>` : ''}
      <div id="ovs-sectors"></div><div id="ovs-map"></div>` : ''}
      ${card('home-plan', "Today's plan", '<button type="button" class="link-btn" data-plan-set>Capital &amp; risk ›</button>').replace('class="home-card"', 'class="home-card plan-hero"')}
      ${visual ? '<h3 class="home-sec-title">My money, watchlist and more</h3>' : ''}
      <div class="home-grid" id="home-grid">
        ${(visual ? otherCards : cards).map(cardHtml).join('')}
      </div>
      ${visual ? '<div id="ovs-groups"></div>' : ''}
      <p class="home-tools"><button type="button" class="link-btn" id="home-customize">Customize Home</button></p>
      ${visual || isKundli() ? '' : root.Overview ? '<div id="home-overview"></div>' : `<div class="idx-row" id="home-idx">${INDICES.map(([n]) => `<div class="idx"><span>${n}</span><b class="skeleton-text">—</b><small>&nbsp;</small></div>`).join('')}</div>`}`;
    container.onclick = e => { const b = e.target.closest('[data-go]'); if (b && root.Nav) Nav.go(b.dataset.go); };
    container.querySelector('#home-customize').onclick = () => customize(container, admin);
    const ks = container.querySelector('[data-kdsearch]'); if (ks) ks.onclick = () => root.Nav && Nav.search();
    if (root.Cockpit) Cockpit.render(container.querySelector('#home-cockpit'));

    if (visual) Overview.render(container, { slots: { tiles: container.querySelector('#ovs-tiles'), sectors: container.querySelector('#ovs-sectors'), map: container.querySelector('#ovs-map'), groups: container.querySelector('#ovs-groups') } });
    else if (container.querySelector('#home-overview')) Overview.render(container.querySelector('#home-overview')); else if (container.querySelector('#home-idx')) indices(container);
    let list = [];
    try { list = (await getJSON('api/watchlist.php?action=list')).items || []; } catch { /* shown below */ }
    watch(list);
    clearInterval(liveTimer);
    if (marketOpen()) liveTimer = setInterval(() => { if (document.body.contains(container) && container.querySelector('#home-watch')) watch(list); else clearInterval(liveTimer); }, 60000);
    opps();
    if (admin && container.querySelector('#home-orders')) orders();
    events(list);
    mindguru(list);
    lesson();
    swing();
    myRules();
    globalCues();
  }

  // Overnight markets that set the tone for the Indian open (Yahoo, delayed)
  const GLOBAL = [['S&P 500 (US)', '^GSPC', 1], ['Nasdaq (US)', '^IXIC', 1], ['Nikkei (Japan)', '^N225', 1], ['Brent crude', 'BZ=F', -1], ['US dollar in ₹', 'INR=X', -1], ['Gold', 'GC=F', 0]];
  async function globalCues() {
    if (!document.querySelector('#home-global')) return;
    const out = await Promise.all(GLOBAL.map(([n, s, dir]) => yahoo(s).then(q => [n, q, dir]).catch(() => [n, null, dir])));
    const ok = out.filter(x => x[1] && x[1].changePct != null);
    if (!ok.length) return fill('home-global', empty('Global prices are not available right now.'));
    const score = ok.reduce((a, [, q, dir]) => a + (Math.abs(q.changePct) < 0.3 ? 0 : Math.sign(q.changePct) * dir), 0);
    const read = score >= 2 ? ['up', 'Supportive: overseas markets are up and crude or the dollar are not rising.'] : score <= -2 ? ['down', 'Weak: overseas markets fell, or crude and the dollar rose. Expect a soft open.'] : ['', 'Mixed: no clear push from overseas.'];
    fill('home-global', `<p class="${read[0]}"><b>${read[1]}</b></p><ul class="q-list">${out.map(([n, q]) => `<li><div><b>${n}</b></div><div class="q-num"><b>${q ? num(q.ltp) : '—'}</b><small class="${tone(q && q.changePct)}">${q && q.changePct != null ? pct(q.changePct) : 'unavailable'}</small></div></li>`).join('')}</ul>
      <p class="citation">Last close or latest delayed price from Yahoo. Rising crude and a rising dollar usually weigh on Indian shares. A reading of the mood, not a forecast.</p>`);
  }

  async function myRules() {
    if (!root.Kundli) return;
    try {
      const r = await Kundli.scanRules();
      if (!r.results.length) return fill('home-rules', '<p class="home-empty">No rules yet. Create one under your name → <b>My rules</b> (try the "Trend template breakout" template), and every evening MarketMind lists the NIFTY 500 stocks that pass it.</p><button class="btn-secondary btn-small" data-myrules>Create a rule</button>');
      fill('home-rules', r.results.map(x => `<div class="rule-hit"><b>${esc(x.rule.name)}</b> <span class="muted">${x.onlyFund ? 'uses fundamentals only: check it in Stock 360°' : `${x.hits.length} stock${x.hits.length === 1 ? '' : 's'}`}</span>
        ${x.hits.length ? `<div class="chips">${x.hits.slice(0, 12).map(h => `<button data-sym="${esc(h.sym)}">${esc(h.sym)}</button>`).join('')}${x.hits.length > 12 ? `<span class="muted">+${x.hits.length - 12} more</span>` : ''}</div>` : ''}
        ${x.skipped ? `<small class="muted">${x.skipped} fundamentals condition(s) checked in each Stock 360°</small>` : ''}</div>`).join('') + `<p class="citation">NIFTY 500, scan of ${esc(r.date)}. Tap a stock for its 360° view.</p>`);
    } catch (e) { fill('home-rules', `<p class="home-empty">${esc(e.message)}. The list fills after the evening scan.</p>`); }
    const b = document.querySelector('[data-myrules]'); if (b) b.onclick = () => Kundli.openRules(() => myRules());
  }

  // Trend-template breakouts from the evening scan, with the paper record so far
  async function swing() {
    let d; try { d = await getJSON('api/swing.php?action=latest'); } catch (e) { return fill('home-swing', `<p class="home-empty">${esc(e.message)}</p>`); }
    if (!d.date) return fill('home-swing', `<p class="home-empty">${esc(d.note || 'No scan yet.')} It runs every trading evening at about 5:15 pm.</p>`);
    const cs = d.closedStats || {}, rec = cs.n ? `Paper record since ${esc(d.start)}: ${cs.n} closed trades, ${Math.round(cs.wins / cs.n * 100)}% winners, average ${cs.avgR > 0 ? '+' : ''}${cs.avgR}R · ${d.open.length} open` : `${d.open.length} paper trades open`;
    const sig = d.signals.slice(0, 8);
    fill('home-swing', `${!d.market.up ? '<p class="warn">NIFTY is below its 200-day average: no new buys (the strategy only works in uptrends).</p>' : ''}
      ${sig.length ? `<ul class="q-list">${sig.map(x => `<li data-sym="${esc(x.sym)}"><div><b>${esc(x.sym)}</b><small>${esc(x.ind)} · stop ₹${x.stop} (${x.riskPct}%)</small></div><div class="q-num"><b>₹${x.close}</b><small>${x.qty} sh for ₹500 risk</small></div></li>`).join('')}</ul>`
        : `<p class="home-empty">No breakout on ${esc(d.date)}.${d.near.length ? ` ${d.near.length} stocks are within 2% of a breakout: ${d.near.slice(0, 5).map(x => esc(x.sym)).join(', ')}.` : ''}</p>`}
      <p class="citation">${rec}. Scan of ${esc(d.date)} (${d.fetched}/${d.universe} stocks).</p>`);
  }

  function lesson() {
    const L = root.MarketMindLibrary && MarketMindLibrary.CONCEPTS;
    if (!L || !L.length) return;
    const day = Math.floor((Date.now() + IST) / 864e5), c = L[day % L.length];
    fill('home-lesson', `<p><b>${esc(c.name)}</b> <small class="muted">${esc(c.category)}</small></p><p class="home-lesson">${esc(String(c.description || '').slice(0, 320))}</p>
      ${(c.rules || []).length ? `<ul class="home-rules">${c.rules.slice(0, 3).map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}`);
  }

  async function indices(container) {
    const out = await Promise.all(INDICES.map(([n, s]) => yahoo(s).then(q => [n, q]).catch(() => [n, null])));
    const el = container.querySelector('#home-idx');
    if (el) el.innerHTML = out.map(([n, q]) => `<div class="idx"><span>${n}</span><b>${q ? num(q.ltp) : '—'}</b><small class="${tone(q && q.changePct)}">${q ? pct(q.changePct) : 'unavailable'}</small></div>`).join('');
  }

  async function watch(list) {
    if (!list.length) return fill('home-watch', empty('No stocks yet. Add some on the Watchlist tab to get buy and sell calls.'));
    const rows = await Promise.all(list.slice(0, 8).map(i => quote(i.symbol).then(q => [i, q]).catch(() => [i, null])));
    fill('home-watch', `<ul class="q-list">${rows.map(([i, q]) => `
      <li data-sym="${esc(i.symbol)}"><div><b>${esc(i.symbol)}</b><small>${esc(i.name || '')}</small></div>
      <div class="q-num"><b>${q ? num(q.ltp) : '—'}</b><small class="chg ${tone(q && q.changePct)}">${q ? pct(q.changePct) : ''}</small></div></li>`).join('')}</ul>
      ${list.length > 8 ? `<p class="home-more">+${list.length - 8} more on the Watchlist</p>` : ''}`);
    // 1-month mini chart next to each stock
    rows.forEach(async ([i]) => {
      const li = document.querySelector(`#home-watch [data-sym="${i.symbol}"] > div`);
      if (!li) return;
      try {
        if (!sparks.has(i.symbol)) { const x = await getJSON(`api/chart.php?symbol=${encodeURIComponent(i.symbol + (/^\d{6}$/.test(i.symbol) ? '.BO' : '.NS'))}&interval=1d&range=1mo`); sparks.set(i.symbol, (x.chart.result[0].indicators.quote[0].close || []).filter(v => v != null)); }
        const c = sparks.get(i.symbol); if (c.length < 2) return;
        const lo = Math.min(...c), hi = Math.max(...c);
        li.insertAdjacentHTML('beforeend', `<svg class="mini-spark" viewBox="0 0 60 18"><polyline fill="none" stroke="${c[c.length - 1] >= c[0] ? 'var(--green)' : 'var(--red)'}" stroke-width="1.5" points="${c.map((v, k) => `${(k / (c.length - 1) * 60).toFixed(1)},${(17 - (v - lo) / (hi - lo || 1) * 16).toFixed(1)}`).join(' ')}"/></svg>`);
      } catch { /* no chart */ }
    });
    // Flash prices that moved since the last refresh
    rows.forEach(([i, q]) => {
      const was = lastPx.get(i.symbol);
      if (q && q.ltp && was && was !== q.ltp && root.UX) UX.flash(document.querySelector(`#home-watch [data-sym="${i.symbol}"] .q-num b`), q.ltp > was);
      if (q && q.ltp) lastPx.set(i.symbol, q.ltp);
    });
  }
  const lastPx = new Map(), sparks = new Map();
  let liveTimer = null;

  async function opps() {
    try {
      const s = await getJSON('api/scan.php?action=latest');
      if (!s.date) return fill('home-opps', empty('No scan yet. It runs by itself after 3:40 pm on trading days.'));
      const strong = s.rows.filter(r => r.verdict === 'Buy' && (window.Tiers ? Tiers.isStrong(r) : r.agree >= 2) && r.rr >= 1.5 && r.trend && r.trend[0] !== 'Bearish')
        .sort((a, b) => b.rr - a.rr).slice(0, 5);
      const near = s.rows.filter(r => r.verdict === 'Buy on dip' && r.dist != null && r.dist <= 3).length;
      fill('home-opps', `${strong.length ? `<ul class="q-list">${strong.map(r => `
        <li><div><b>${esc(r.symbol)}</b><small>Stop ${num(r.stop)} · Target ${num(r.target)}</small></div>
        <div class="q-num"><span class="call-pill buy">BUY</span><small>R:R ${r.rr}</small></div></li>`).join('')}</ul>`
        : empty('No strong buy setups in the last scan.')}
        <p class="home-more">Scan of ${new Date(s.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}${near ? ` · ${near} more near their buy zone` : ''}</p>`);
    } catch (e) { fill('home-opps', empty('Could not load the scan: ' + esc(e.message))); }
  }

  async function orders() {
    try {
      const st = await getJSON('api/trade.php?action=state');
      const pending = st.orders.filter(o => o.status === 'pending');
      const open = st.orders.filter(o => ['placed', 'filled', 'open'].includes(o.status)).length;
      const mode = { live: 'Live', man: 'Manual', test: 'Test' }[st.mode] || st.mode;
      fill('home-orders', `<div class="stat-row">
        <div><span>Waiting for you</span><b class="${pending.length ? 'attn' : ''}">${pending.length}</b></div>
        <div><span>Open</span><b>${open}</b></div>
        <div><span>Mode</span><b class="small-b">${esc(mode)}</b></div></div>
        ${pending.length ? `<ul class="q-list">${pending.slice(0, 3).map(o => `<li><div><b>${esc(o.symbol)}</b><small>${esc(o.product || '')}</small></div><div class="q-num"><span class="call-pill ${o.side === 'sell' ? 'sell' : 'buy'}">${esc(String(o.side || '').toUpperCase())}</span><small>${num(+o.limit_price)}</small></div></li>`).join('')}</ul>` : ''}`);
    } catch (e) { fill('home-orders', empty('Could not load orders.')); }
  }

  async function events(list) {
    try {
      const cal = await getJSON('api/events.php?action=calendar');
      const mine = new Set(list.map(i => i.symbol));
      const until = new Date(Date.now() + IST + 21 * 864e5).toISOString().slice(0, 10);
      const rows = [
        ...cal.meetings.filter(m => mine.has(m.symbol) && m.date <= until).map(m => ({ date: m.date, symbol: m.symbol, what: m.results ? 'Results' : (m.purpose || 'Board meeting') })),
        ...cal.actions.filter(a => mine.has(a.symbol) && a.exDate <= until).map(a => ({ date: a.exDate, symbol: a.symbol, what: a.purpose || a.subject || 'Corporate action' })),
      ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
      if (!list.length) return fill('home-events', empty('Results dates for your Watchlist stocks show here.'));
      fill('home-events', rows.length ? `<ul class="ev-list">${rows.map(r => `<li><time>${new Date(r.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</time><div><b>${esc(r.symbol)}</b><small>${esc(String(r.what).slice(0, 60))}</small></div></li>`).join('')}</ul>`
        : empty('No results or corporate actions for your Watchlist in the next 3 weeks.'));
    } catch { fill('home-events', empty('Could not load the calendar.')); }
  }

  async function mindguru(list) {
    try {
      const [brain, ws] = await Promise.all([
        getJSON('api/mindguru.php?action=brain').catch(() => null),
        list.length ? getJSON('api/mindguru.php?action=watch_stats&symbols=' + encodeURIComponent(list.map(i => i.symbol).join(','))) : Promise.resolve({ stats: {} }),
      ]);
      const st = Object.values(ws.stats || {});
      const judged = st.reduce((a, s) => a + s.judged, 0), right = st.reduce((a, s) => a + s.right, 0), pending = st.reduce((a, s) => a + s.pending, 0);
      const gen = brain && (brain.generation || (brain.brain && brain.brain.generation));
      fill('home-mg', `<div class="stat-row">
        <div><span>Watchlist calls right</span><b>${judged ? `${right}/${judged}` : '—'}</b></div>
        <div><span>Still open</span><b>${pending}</b></div>
        ${gen ? `<div><span>Generation</span><b>${gen}</b></div>` : ''}</div>
        <p class="home-more">${judged ? 'Calls are checked against the real price every day.' : 'Calls are being tracked. Results come in as targets or stops are reached.'}</p>`);
    } catch { fill('home-mg', empty('Could not load MindGuru.')); }
  }

  root.Home = { renderPage };
})(window);

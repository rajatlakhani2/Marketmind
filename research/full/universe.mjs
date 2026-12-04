// Builds the full-market stock list: every NSE equity (main board + SME) and every BSE company not listed on NSE.
// Companies on both exchanges appear once (matched by ISIN, NSE preferred). Sources, in order:
//   NSE EQUITY_L.csv and SME_EQUITY_L.csv · BSE's active scrip list · ICICI Direct's security master (backup for both)
// Output: universe.json  [{ sym, ex, y (Yahoo symbol), y2 (second Yahoo guess), isin, name }]
import { writeFileSync, mkdirSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', Accept: '*/*' };
async function get(url, headers = {}) {
  for (let a = 0; a < 3; a++) {
    try { const r = await fetch(url, { headers: { ...UA, ...headers } }); if (r.ok) return r; console.log(url, 'HTTP', r.status); }
    catch (e) { console.log(url, e.message); }
    await new Promise(r => setTimeout(r, 2000));
  }
  return null;
}
function csv(text) {
  const rows = text.trim().split(/\r?\n/).map(l => { const o = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(cur.trim()); cur = ''; } else cur += ch; } o.push(cur.trim()); return o; });
  const h = rows.shift().map(x => x.trim().toUpperCase());
  return rows.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

const nse = new Map(), bse = new Map();
for (const url of ['https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv', 'https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv']) {
  const r = await get(url, { Referer: 'https://www.nseindia.com/' }); if (!r) continue;
  for (const x of csv(await r.text())) {
    const sym = x.SYMBOL, isin = x['ISIN NUMBER'] || x.ISIN_NUMBER || x.ISIN, series = x.SERIES || x[' SERIES'];
    if (sym && isin && /^(EQ|BE|BZ|SM|ST|SZ)$/.test(series || 'EQ')) nse.set(isin, { sym, isin, name: x['NAME OF COMPANY'] || x.NAME_OF_COMPANY || sym, sme: url.includes('SME') });
  }
  console.log(url.split('/').pop(), 'NSE so far', nse.size);
}
{
  const r = await get('https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active', { Referer: 'https://www.bseindia.com/', Origin: 'https://www.bseindia.com', Accept: 'application/json' });
  if (r) {
    try {
      for (const x of await r.json()) {
        const isin = x.ISIN_NUMBER, code = String(x.SCRIP_CD || '').trim();
        if (isin && code && /^INE/.test(isin)) bse.set(isin, { code, id: String(x.scrip_id || '').trim(), isin, name: x.Scrip_Name || x.Issuer_Name || code });
      }
    } catch (e) { console.log('BSE list unreadable', e.message); }
  }
  console.log('BSE list', bse.size);
}
// ICICI security master as backup (or to fill gaps)
if (nse.size < 1500 || bse.size < 3000) {
  const r = await get('https://directlink.icicidirect.com/MotherAppMaster/SecurityMaster.zip');
  if (r) {
    mkdirSync('/tmp/sm', { recursive: true }); writeFileSync('/tmp/sm/m.zip', Buffer.from(await r.arrayBuffer()));
    execSync('cd /tmp/sm && unzip -o -q m.zip');
    for (const f of readdirSync('/tmp/sm')) {
      if (!/\.txt$/i.test(f)) continue;
      const isN = /^NSEScrip/i.test(f), isB = /^BSEScrip/i.test(f); if (!isN && !isB) continue;
      const lines = readFileSync('/tmp/sm/' + f, 'utf8').split(/\r?\n/); const h = lines.shift().split(',').map(x => x.replace(/"/g, '').trim().toLowerCase());
      const col = k => h.findIndex(x => x === k);
      for (const l of lines) {
        const p = l.split(',').map(x => x.replace(/"/g, '').trim()); if (p.length < 5) continue;
        const isin = p[col('isincode')] || p[col('isin')], series = p[col('series')] || '';
        if (!isin || !/^INE/.test(isin)) continue;
        if (isN && nse.size < 1500 && /^(EQ|BE|BZ|SM|ST)$/.test(series) && !nse.has(isin)) { const sym = p[col('exchangecode')] || p[col('symbol')]; if (sym) nse.set(isin, { sym, isin, name: p[col('companyname')] || sym }); }
        if (isB && bse.size < 3000 && !bse.has(isin)) { const code = p[col('token')] || p[col('scripcode')]; const id = p[col('exchangecode')] || ''; if (code) bse.set(isin, { code, id, isin, name: p[col('companyname')] || id || code }); }
      }
    }
    console.log('after ICICI master: NSE', nse.size, 'BSE', bse.size);
  }
}
const out = [];
for (const x of nse.values()) out.push({ sym: x.sym, ex: x.sme ? 'NSE-SME' : 'NSE', y: x.sym + '.NS', isin: x.isin, name: x.name });
for (const x of bse.values()) if (!nse.has(x.isin)) out.push({ sym: x.code, ex: 'BSE', y: (x.id || x.code) + '.BO', y2: x.code + '.BO', isin: x.isin, name: x.name });
if (out.length < 1000) { console.log('Stock list too short:', out.length); process.exit(1); }
writeFileSync('universe.json', JSON.stringify(out));
console.log(`universe: ${out.length} (NSE ${out.filter(x => x.ex === 'NSE').length}, NSE-SME ${out.filter(x => x.ex === 'NSE-SME').length}, BSE-only ${out.filter(x => x.ex === 'BSE').length})`);

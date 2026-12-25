<?php
// MarketMind AI — "money flow" data for each NSE share, from the full-market test of 17 Dec 2026
// (research/full/test_signals.mjs, results on the research-full branch, SIGNALS.md):
//   • Delivery %: trend buys taken on a day when delivery was well below the share's own normal did clearly worse
//     (+0.00R / +0.04R vs +0.08R / +0.11R), so such days are flagged "low delivery".
//   • Promoter buying: trend buys with promoters buying in the market in the 90 days before did better
//     (+0.14R / +0.16R vs +0.02R / +0.07R).
// Used by api/kundli.php (?action=flow / flow_many). Needs kd_get, kd_cache_get, kd_cache_put, kd_num from kundli.php.

declare(strict_types=1);

const FLOW_DAYS = 21;          // today + 20 days of "normal"
const FLOW_LOW_PTS = 10.0;     // delivery this many points below its 20-day average = low (as in the test)

// ---------- delivery: NSE's daily file sec_bhavdata_full_DDMMYYYY.csv (has DELIV_PER) ----------
function flow_day(DateTime $d): ?array {
    $key = 'flowday|' . $d->format('Ymd');
    $today = (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Ymd');
    if ($hit = kd_cache_get($key, 86400 * 45)) return $hit['rows'] ? $hit : null;
    [$s, $b] = kd_get('https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_' . $d->format('dmY') . '.csv', ['Accept: text/csv,*/*', 'Referer: https://www.nseindia.com/'], false, 30);
    if ($s !== 200 || strpos($b, 'DELIV_PER') === false) {
        // a holiday (or a day not published yet): remember a holiday only once the day is safely past
        if ($s === 404 && $d->format('Ymd') < $today) kd_cache_put($key, ['date' => $d->format('Y-m-d'), 'rows' => []]);
        return null;
    }
    $lines = preg_split('/\r?\n/', trim($b));
    $ix = array_flip(array_map('trim', str_getcsv((string) array_shift($lines))));
    $rows = [];
    foreach ($lines as $ln) {
        $c = array_map('trim', str_getcsv($ln));
        if (!in_array($c[$ix['SERIES']] ?? '', ['EQ', 'BE', 'BZ', 'SM', 'ST'], true)) continue;
        $rows[$c[$ix['SYMBOL']]] = [kd_num($c[$ix['DELIV_PER']] ?? null), kd_num($c[$ix['DELIV_QTY']] ?? null), kd_num($c[$ix['TURNOVER_LACS']] ?? null)];
    }
    $map = ['date' => $d->format('Y-m-d'), 'rows' => $rows];
    kd_cache_put($key, $map);
    return $map;
}

// The last 21 trading days for every share, cached for the latest date: { date, days: [...], rows: { SYM: { p: [...%], q: [...qty], t: turnover lakh } } }
function flow_delivery(): ?array {
    if ($hit = kd_cache_get('flowsum', 3 * 3600)) return $hit;
    if (kd_cache_get('flowsum-fail', 20 * 60)) return null;   // NSE didn't answer a few minutes ago: don't keep every page waiting
    @set_time_limit(180);
    $tz = new DateTimeZone('Asia/Kolkata');
    $days = [];
    for ($i = 0; $i < 45 && count($days) < FLOW_DAYS; $i++) {
        $d = new DateTime("-$i days", $tz);
        if ((int) $d->format('N') >= 6) continue;
        if ($i === 0 && (int) $d->format('G') < 19) continue;      // NSE publishes the day's file in the evening
        if ($m = flow_day($d)) $days[] = $m;
    }
    if (count($days) < 5) { kd_cache_put('flowsum-fail', ['at' => time()]); return null; }
    $days = array_reverse($days);   // oldest first
    $rows = [];
    foreach ($days as $k => $m) foreach ($m['rows'] as $sym => [$p, $q, $t]) {
        if (!isset($rows[$sym])) $rows[$sym] = ['p' => array_fill(0, count($days), null), 'q' => array_fill(0, count($days), null), 't' => null];
        $rows[$sym]['p'][$k] = $p; $rows[$sym]['q'][$k] = $q; $rows[$sym]['t'] = $t;
    }
    $out = ['date' => end($days)['date'], 'days' => array_map(fn($m) => $m['date'], $days), 'rows' => $rows];
    kd_cache_put('flowsum', $out);
    return $out;
}

// One share: today's delivery, its 20-day normal, and whether today counts as "low"
function flow_deliv_for(?array $all, string $sym): ?array {
    if (!$all || !isset($all['rows'][$sym])) return null;
    $r = $all['rows'][$sym]; $n = count($all['days']);
    $today = $r['p'][$n - 1];
    if ($today === null) return ['date' => $all['date'], 'pct' => null, 'note' => 'not traded in the EQ series on ' . $all['date']];
    $prev = array_values(array_filter(array_slice($r['p'], 0, $n - 1), fn($x) => $x !== null));
    $prevQ = array_values(array_filter(array_slice($r['q'], 0, $n - 1), fn($x) => $x !== null));
    $avg = count($prev) >= 10 ? array_sum($prev) / count($prev) : null;
    $avgQ = count($prevQ) >= 10 ? array_sum($prevQ) / count($prevQ) : null;
    $rel = $avg !== null ? $today - $avg : null;
    return ['date' => $all['date'], 'pct' => round($today, 2), 'normal' => $avg !== null ? round($avg, 2) : null, 'rel' => $rel !== null ? round($rel, 2) : null,
        'qty' => $r['q'][$n - 1], 'qtyX' => $avgQ ? round($r['q'][$n - 1] / $avgQ, 2) : null, 'turnoverLakh' => $r['t'],
        'low' => $rel !== null && $rel <= -FLOW_LOW_PTS, 'hist' => array_map(fn($d, $p) => [$d, $p], $all['days'], $r['p'])];
}

// ---------- promoter buying: NSE's insider-trading feed (new XBRL system since May 2026) ----------
function flow_norm_name(string $s): string {
    $s = strtolower(html_entity_decode($s));
    $s = preg_replace('/\b(limited|ltd|the|and|india|co|company|corporation|corp|inc|pvt|private)\b/', ' ', str_replace(['&', '.', ',', '(', ')', '-', "'"], ' ', $s));
    return preg_replace('/\s+/', '', (string) $s);
}
function flow_name_map(): array {
    if ($hit = kd_cache_get('flownames', 86400)) return $hit;
    $map = [];
    foreach (mm_db()->query("SELECT symbol, name FROM stocks WHERE exchange = 'NSE' AND is_active = 1") as $r) {
        $k = flow_norm_name((string) $r['name']); if ($k !== '' && !isset($map[$k])) $map[$k] = (string) $r['symbol'];
    }
    kd_cache_put('flownames', $map);
    return $map;
}
function flow_pit_month(DateTime $from, DateTime $to, bool $current): ?array {
    $key = 'flowpit|' . $from->format('Ymd') . '|' . $to->format('Ymd');
    if ($hit = kd_cache_get($key, $current ? 4 * 3600 : 86400 * 60)) return $hit;
    $j = kd_nse('/api/corporate-IT-PIT-Annual?index=equities&from_date=' . $from->format('d-m-Y') . '&to_date=' . $to->format('d-m-Y'), '/companies-listing/corporate-filings-insider-trading', 90);
    if (!is_array($j)) return null;
    $rows = isset($j['data']) && is_array($j['data']) ? $j['data'] : $j;
    // keep only promoters' equity trades, one line per transaction (the feed repeats a trade for each group member)
    $keep = []; $seen = [];
    foreach ($rows as $r) {
        if (!is_array($r) || stripos((string) ($r['categoryPromoter'] ?? ''), 'promoter') === false) continue;
        if (stripos((string) ($r['type'] ?? 'Equity'), 'equity') === false) continue;
        $bv = kd_num($r['buyValueSecurities'] ?? null) ?? 0.0; $sv = kd_num($r['saleValueSecurities'] ?? null) ?? 0.0;
        if ($bv <= 0 && $sv <= 0) continue;
        $dt = DateTime::createFromFormat('d-M-Y H:i', (string) ($r['brodcastDt'] ?? '')) ?: DateTime::createFromFormat('d-M-Y', substr((string) ($r['brodcastDt'] ?? ''), 0, 11));
        if (!$dt) continue;
        $sig = implode('|', [$r['companyName'] ?? '', $r['fromDtAllotment'] ?? '', $r['toDtAllotment'] ?? '', $bv, $sv, $r['buyNoOfShares'] ?? '', $r['saleNoOfShares'] ?? '']);
        if (isset($seen[$sig])) continue; $seen[$sig] = true;
        $keep[] = ['c' => (string) ($r['companyName'] ?? ''), 'd' => $dt->format('Y-m-d'), 'who' => (string) ($r['promoterName'] ?? ''),
            'buy' => $bv, 'sell' => $sv, 'pct' => kd_num($r['buyPerTotEquShares'] ?? null), 'from' => (string) ($r['fromDtAllotment'] ?? '')];
    }
    kd_cache_put($key, $keep);
    return $keep;
}
// Promoter trades of the last ~100 days, by NSE symbol
function flow_promoters(): array {
    if ($hit = kd_cache_get('flowpromo', 4 * 3600)) return $hit;
    if ($f = kd_cache_get('flowpromo-fail', 20 * 60)) return $f;
    @set_time_limit(180);
    $tz = new DateTimeZone('Asia/Kolkata'); $now = new DateTime('now', $tz);
    $all = []; $ok = true;
    for ($k = 3; $k >= 0; $k--) {
        $from = (new DateTime('first day of this month', $tz))->modify("-$k month");
        $to = (clone $from)->modify('last day of this month'); if ($to > $now) $to = clone $now;
        $part = flow_pit_month($from, $to, $k === 0 || $k === 1);
        if ($part === null) { $ok = false; continue; }
        $all = array_merge($all, $part);
    }
    $names = flow_name_map(); $by = []; $unmatched = 0; $seen = [];
    foreach ($all as $r) {
        $sig = $r['c'] . '|' . $r['from'] . '|' . $r['buy'] . '|' . $r['sell'] . '|' . $r['d'];
        if (isset($seen[$sig])) continue; $seen[$sig] = true;
        $sym = $names[flow_norm_name($r['c'])] ?? null;
        if (!$sym) { $unmatched++; continue; }
        $by[$sym][] = $r;
    }
    $out = ['at' => time(), 'complete' => $ok, 'unmatched' => $unmatched, 'rows' => $by];
    if ($all) kd_cache_put('flowpromo', $out); else kd_cache_put('flowpromo-fail', $out);
    return $out;
}
// One share: promoter market buys in the last 90 days. The feed doesn't say whether a buy was on the market, so a buy
// is skipped when promoters also sold within 3 days (an inter-se transfer) or when it is over 2% of the equity (an
// allotment); buys under ₹10 lakh are left out, as in the test.
function flow_promo_for(array $p, string $sym): array {
    $rows = $p['rows'][$sym] ?? [];
    $since = (new DateTime('-90 days', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
    $buys = []; $sold = 0.0;
    foreach ($rows as $r) {
        if ($r['d'] < $since) continue;
        if ($r['sell'] > 0) $sold += $r['sell'];
        if ($r['buy'] < 1e6 || ($r['pct'] !== null && $r['pct'] > 2)) continue;
        $sameTime = 0.0;
        foreach ($rows as $x) if ($x['sell'] > 0 && abs(strtotime($x['d']) - strtotime($r['d'])) <= 3 * 86400) $sameTime += $x['sell'];
        if ($sameTime >= 0.5 * $r['buy']) continue;
        $buys[] = ['date' => $r['d'], 'who' => $r['who'], 'value' => round($r['buy']), 'pct' => $r['pct']];
    }
    usort($buys, fn($a, $b) => strcmp($b['date'], $a['date']));
    return ['bought' => (bool) $buys, 'total' => round(array_sum(array_column($buys, 'value'))), 'buys' => array_slice($buys, 0, 8), 'sold' => round($sold),
        'last' => $buys ? $buys[0]['date'] : null, 'complete' => (bool) ($p['complete'] ?? false)];
}

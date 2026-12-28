<?php
// MarketMind AI — evening alerts (owner's request, 29 Dec 2026).
// Every weekday evening the GitHub job (momentum-live.yml → research/live/report_card.mjs) uploads
// data/alerts-today.json: today's signals of the strategies that count in the call (Golden Cross etc.), the app's Buy
// calls, today's warnings (heavy-volume gap-down; sell zone + rejection candle on mid/small shares) for every share
// it checked, and the momentum paper portfolio's swaps on a rebalance day. This file matches it with each user's
// watchlist and holdings (the share names the app saves when it loads broker holdings) and, once per file:
//   • keeps the day's alerts in the user's settings ('evening_alerts', last 15 days) for the Alerts window
//   • sends one push notification (kind 'signals') and, when the contact is an email address, one email
// Processing starts when the job calls api/signals.php?action=notify&nonce=… (the nonce must match the file, so a
// stranger can only make it process the file that is already there, once), or when a user opens the app.

declare(strict_types=1);
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === realpath(__FILE__)) { http_response_code(404); exit; }

require_once __DIR__ . '/push.php';

function mm_signals_file(): string { return dirname(__DIR__, 2) . '/data/alerts-today.json'; }

const MM_SIGNAL_SAY = [
    'lib_s_golden_cross' => 'Golden Cross: a new long-term uptrend (the strongest tested strategy)',
    'lib_s_high52' => 'near its 52-week high (tested strategy, counts half)',
    'lib_s_supertrend_flip' => 'trend turned up (tested strategy, counts half)',
    'lib_s_moving_momentum' => 'uptrend dip with momentum returning (tested strategy, counts half)',
];

// Returns what happened: ['skipped' => why] or counts.
function mm_signals_process(PDO $pdo, ?string $nonce = null): array {
    $f = mm_signals_file();
    if (!is_file($f)) return ['skipped' => 'no alerts file yet'];
    $d = json_decode((string) file_get_contents($f), true);
    if (!is_array($d) || empty($d['asOf']) || empty($d['nonce'])) return ['skipped' => 'unreadable file'];
    if ($nonce !== null && !hash_equals((string) $d['nonce'], $nonce)) return ['skipped' => 'nonce does not match'];
    if (strtotime((string) $d['asOf']) < time() - 5 * 86400) return ['skipped' => 'file is old'];
    // one process at a time (the job's call and a user opening the app can arrive together): no double sends
    $lock = (int) $pdo->query("SELECT GET_LOCK('mm_signals', 0)")->fetchColumn();
    if ($lock !== 1) return ['skipped' => 'already running'];
    try {
        $done = mm_get_meta($pdo, 'signals_done');
        if (($done['nonce'] ?? '') === $d['nonce'] || ($done['asOf'] ?? '') === $d['asOf']) return ['skipped' => 'already done for ' . $d['asOf']];
        mm_set_meta($pdo, 'signals_done', ['asOf' => $d['asOf'], 'nonce' => $d['nonce'], 'at' => mm_now()]);
    } finally { $pdo->query("SELECT RELEASE_LOCK('mm_signals')"); }

    $signals = is_array($d['signals'] ?? null) ? $d['signals'] : [];
    $buy = array_flip(is_array($d['buy'] ?? null) ? $d['buy'] : []);
    $warn = is_array($d['warn'] ?? null) ? $d['warn'] : [];
    $mom = is_array($d['momentum'] ?? null) ? $d['momentum'] : null;
    $users = $pdo->query('SELECT id, username, display_name, contact FROM users WHERE is_active = 1')->fetchAll();
    $wl = $pdo->prepare('SELECT symbol FROM user_watchlist WHERE user_id = ?');
    $hs = $pdo->prepare("SELECT value_json FROM user_settings WHERE user_id = ? AND setting_key = 'held_symbols'");
    $out = ['users' => 0, 'pushed' => 0, 'emailed' => 0, 'asOf' => $d['asOf']];
    foreach ($users as $u) {
        $uid = (int) $u['id'];
        $wl->execute([$uid]); $watch = array_flip(array_map('strtoupper', $wl->fetchAll(PDO::FETCH_COLUMN)));
        $hs->execute([$uid]); $h = json_decode((string) $hs->fetchColumn(), true);
        $held = is_array($h) && !empty($h['syms']) && strtotime((string) ($h['d'] ?? '2000-01-01')) >= time() - 45 * 86400 ? array_flip(array_map('strtoupper', $h['syms'])) : [];
        $items = [];
        foreach ($held + $watch as $sym => $_) {
            $sym = (string) $sym; $own = isset($held[$sym]);
            foreach ($warn[$sym] ?? [] as $w) {
                if ($w === 'gapdown') $items[] = ['sym' => $sym, 'k' => 'warn', 't' => $own ? 'you hold it: heavy-volume gap-down today that closed weak, often bad news such as poor results. Such shares trailed NIFTY by about 2% over 1–3 months in the test. Check your exit plan; avoid adding.' : 'heavy-volume gap-down today that closed weak. Avoid buying for now.'];
                if ($w === 'sellzone') $items[] = ['sym' => $sym, 'k' => 'warn', 't' => $own ? 'you hold it: price at a sell zone with a rejection candle. Consider booking some profit.' : 'price at a sell zone with a rejection candle. Avoid buying here.'];
            }
            foreach ($signals[$sym] ?? [] as $id) if (isset(MM_SIGNAL_SAY[$id]) && ($id === 'lib_s_golden_cross' || !$own))
                $items[] = ['sym' => $sym, 'k' => $id === 'lib_s_golden_cross' ? 'golden' : 'signal', 't' => MM_SIGNAL_SAY[$id] . ($own ? ' (you hold it)' : '')];
            if (isset($buy[$sym]) && !$own && empty($warn[$sym])) $items[] = ['sym' => $sym, 'k' => 'buy', 't' => "the app's call is Buy today. Open Stock 360 for the entry, stop-loss and target."];
        }
        if ($mom) foreach ($mom['portfolios'] ?? [] as $p) {
            if (empty($p['in']) && empty($p['out'])) continue;
            $items[] = ['sym' => '', 'k' => 'momentum', 't' => sprintf('Momentum top 30 (paper) — %s: in %s; out %s', $p['id'] === 'always' ? 'always invested' : ($p['id'] === 'safety' ? 'safety switch' : 'calm momentum'),
                $p['in'] ? implode(', ', array_slice($p['in'], 0, 12)) . (count($p['in']) > 12 ? ' and ' . (count($p['in']) - 12) . ' more' : '') : 'none',
                $p['out'] ? implode(', ', array_slice($p['out'], 0, 12)) . (count($p['out']) > 12 ? ' and ' . (count($p['out']) - 12) . ' more' : '') : 'none')];
        }
        if (!$items) continue;
        // warnings first, then Golden Cross, then the rest
        $rank = ['warn' => 0, 'golden' => 1, 'buy' => 2, 'signal' => 3, 'momentum' => 4];
        usort($items, fn($a, $b) => ($rank[$a['k']] ?? 9) <=> ($rank[$b['k']] ?? 9));
        $out['users']++;
        // keep for the Alerts window
        $st = $pdo->prepare("SELECT value_json FROM user_settings WHERE user_id = ? AND setting_key = 'evening_alerts'"); $st->execute([$uid]);
        $log = json_decode((string) $st->fetchColumn(), true); if (!is_array($log)) $log = [];
        $log = array_values(array_filter($log, fn($x) => ($x['d'] ?? '') !== $d['asOf']));
        array_unshift($log, ['d' => $d['asOf'], 'seen' => false, 'items' => array_slice($items, 0, 60)]);
        $log = array_slice($log, 0, 15);
        $pdo->prepare("DELETE FROM user_settings WHERE user_id = ? AND setting_key = 'evening_alerts'")->execute([$uid]);
        $pdo->prepare('INSERT INTO user_settings (user_id, setting_key, value_json, updated_at) VALUES (?, ?, ?, ?)')->execute([$uid, 'evening_alerts', json_encode($log), mm_now()]);
        // one push and one email
        $line = fn($x) => ($x['sym'] ? $x['sym'] . ': ' : '') . $x['t'];
        $nW = count(array_filter($items, fn($x) => $x['k'] === 'warn'));
        $title = $nW ? ($nW === 1 ? 'Warning on ' . $items[0]['sym'] : "$nW warnings on your shares") : (count($items) === 1 ? ($items[0]['sym'] ?: 'Momentum top 30') . ': evening alert' : count($items) . ' evening alerts');
        $short = implode(' · ', array_map(fn($x) => ($x['sym'] ?: 'Momentum') . ' ' . ['warn' => '⚠️', 'golden' => 'Golden Cross', 'buy' => 'Buy', 'signal' => 'signal', 'momentum' => 'swaps'][$x['k']], array_slice($items, 0, 6)));
        try { $out['pushed'] += mm_push_user($pdo, $uid, 'signals', $title, $short . (count($items) > 6 ? ' and more' : ''), ['page' => 'alerts']); } catch (Throwable $e) { error_log('MarketMind push: ' . $e->getMessage()); }
        if (filter_var($u['contact'], FILTER_VALIDATE_EMAIL)) {
            $body = 'Hello ' . ($u['display_name'] ?: $u['username']) . ",\n\nMarketMind evening alerts for " . date('j M Y', strtotime($d['asOf'])) . " (after the close):\n\n" . implode("\n", array_map(fn($x) => '- ' . $line($x), $items))
                . "\n\nFrom the 10-year tests: these are signals and warnings, not orders. Open MarketMind for the full check.\nTo stop these emails, switch off 'Evening alerts' in MarketMind (bell icon → Alerts).\n";
            $st = $pdo->prepare("SELECT value_json FROM user_settings WHERE user_id = ? AND setting_key = 'evening_email'"); $st->execute([$uid]);
            if (json_decode((string) $st->fetchColumn(), true) !== false && @mail($u['contact'], 'MarketMind: ' . $title, $body, 'Content-Type: text/plain; charset=utf-8')) $out['emailed']++;
        }
    }
    return $out;
}

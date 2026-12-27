<?php
// MarketMind AI — strategy tiers (Proven / Watch / Not proven).
//
// GET  ?action=get                         -> { tiers: { id: {tier, btTier, override, bt, live, why} }, backtestAt, rules, history }
// POST ?action=backtest {cfg, stats}       (admin) apply a finished swing back-test (3+ years, 50+ stocks)
// POST ?action=override {id, tier}         (admin) tier = proven|watch|unproven, or '' to go back to automatic
//
// Rules (decided 10 Nov 2026):
//   Proven     : 100+ trades, average at least +0.10R after costs, positive in at least half the years
//   Watch      : 30+ trades, average at least +0.05R (raised from "above 0" on 12 Nov 2026)
//   Not proven : everything else
//   Buffer so tiers don't flip every month: a Proven strategy stays Proven while it holds +0.05R and
//   misses at most one more year than the rule allows; a Watch strategy stays Watch down to +0.04R.
//   Live MindGuru results (source "live") move a strategy one tier: down after 30+ trades at −0.10R or worse,
//   up after 50+ trades at +0.15R or better. A tier set by hand always wins.
// From 28 Dec 2026 (owner's decision): the base tier of every library strategy comes from the full-market test
// (4 Dec 2026: 4,502 NSE + BSE shares, ~10 years, tradeable shares only, after costs; research-full branch), judged
// with the same rules. The in-app back-test (fewer, larger shares) is still recorded and shown, but no longer sets
// the tier. Result: 1 Proven (Golden Cross), 3 Watch, the other 20 shown but not counted.

declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/stocks.php';
require __DIR__ . '/lib/mindguru.php';

const TIER_ORDER = ['unproven', 'watch', 'proven'];

// Starting point: the back-test of 10 Nov 2026 (99 stocks, 5 years, 36,259 trades)
function tiers_seed(): array {
    $bt = [
        'lib_s_golden_cross' => ['name' => 'Golden Cross', 'avg' => 0.19, 'yearsPos' => 4, 'years' => 6, 'tier' => 'proven'],
        'lib_s_adx_ema_pullback' => ['name' => 'ADX Pullback to 20 EMA', 'avg' => 0.14, 'yearsPos' => 4, 'years' => 6, 'tier' => 'proven'],
        'lib_s_supertrend_flip' => ['name' => 'Supertrend Flip', 'avg' => 0.12, 'yearsPos' => 3, 'years' => 6, 'tier' => 'proven'],
        'lib_s_macd_cross_below_zero' => ['name' => 'MACD Cross Below Zero', 'tier' => 'watch'],
        'lib_s_high52' => ['name' => '52-Week High', 'tier' => 'watch'],
        'lib_s_rsi_divergence' => ['name' => 'RSI Divergence', 'tier' => 'watch'],
        'lib_s_morning_star_demand' => ['name' => 'Morning Star', 'tier' => 'watch'],
    ];
    return ['backtestAt' => '2026-11-10 00:00:00', 'cfg' => ['style' => 'swing', 'years' => 5, 'symbols' => 99, 'seed' => true], 'bt' => $bt, 'overrides' => [], 'history' => []];
}

// Full-market test of 4 Dec 2026: trades, average R, positive years / years, average R in FY 2023-24 on
function tiers_fullmarket(): array {
    $r = [
        'lib_s_golden_cross' => [3862, 0.134, 6, 10, 0.170], 'lib_s_high52' => [26077, 0.095, 4, 10, 0.110],
        'lib_s_supertrend_flip' => [6377, 0.056, 3, 10, 0.043], 'lib_s_moving_momentum' => [15105, 0.052, 4, 10, 0.008],
        'lib_s_zone_candle_short' => [20317, 0.047, 7, 10, 0.049], 'lib_s_macd_cross_below_zero' => [14980, 0.032, 5, 10, -0.029],
        'lib_s_three_soldiers' => [834, 0.010, 4, 10, 0.043], 'lib_s_donchian20' => [32324, 0.004, 4, 10, 0.011],
        'lib_s_adx_ema_pullback' => [35284, 0.001, 4, 10, 0.031], 'lib_s_ks_demand' => [12204, -0.016, 3, 10, -0.013],
        'lib_s_zone_candle_long' => [12682, -0.018, 3, 10, -0.049], 'lib_s_bb_lower_bounce' => [19197, -0.024, 3, 10, -0.038],
        'lib_s_rsi_divergence' => [6057, -0.025, 5, 10, -0.082], 'lib_s_bb_squeeze' => [2579, -0.027, 4, 10, -0.156],
        'lib_s_rsi_bull_range' => [31702, -0.031, 3, 10, 0.003], 'lib_s_ks_supply' => [12463, -0.040, 5, 10, -0.064],
        'lib_s_rsi2' => [69662, -0.045, 2, 10, -0.022], 'lib_s_inside_bar' => [42086, -0.061, 3, 10, -0.079],
        'lib_s_nr7' => [43946, -0.074, 2, 10, -0.076], 'lib_s_morning_star_demand' => [2470, -0.090, 3, 10, -0.098],
        'lib_s_sd_flip' => [46731, -0.120, 1, 10, -0.097], 'lib_s_engulfing_support' => [10001, -0.127, 1, 10, -0.156],
        'lib_s_breakdown20' => [18004, -0.161, 2, 10, -0.224], 'lib_s_ma50_pullback' => [11117, -0.164, 2, 10, -0.201],
    ];
    return array_map(fn($x) => ['n' => $x[0], 'avg' => $x[1], 'yearsPos' => $x[2], 'years' => $x[3], 'recent' => $x[4]], $r);
}
const TIERS_FM_NOTE = 'Full-market test 4 Dec 2026 · 4,502 shares · 10 years';

function tiers_meta(PDO $pdo): array { return mm_get_meta($pdo, 'tiers') ?? tiers_seed(); }

function tier_from_backtest(array $s, ?string $prev): string {
    $n = (int) ($s['n'] ?? 0); $avg = (float) ($s['avg'] ?? 0);
    $years = (int) ($s['years'] ?? 0); $pos = (int) ($s['yearsPos'] ?? 0);
    $halfOk = $years === 0 || $pos * 2 >= $years;
    if ($n >= 100 && $avg >= 0.10 && $halfOk) return 'proven';
    if ($prev === 'proven' && $n >= 100 && $avg >= 0.05 && ($years === 0 || ($pos + 1) * 2 >= $years)) return 'proven';
    if ($n >= 30 && $avg >= 0.05) return 'watch';
    if (in_array($prev, ['watch', 'proven'], true) && $n >= 30 && $avg >= 0.04) return 'watch';
    return 'unproven';
}

function tier_step(string $t, int $d): string {
    $i = max(0, min(2, array_search($t, TIER_ORDER, true) + $d));
    return TIER_ORDER[$i];
}

function tiers_effective(PDO $pdo, array $meta): array {
    $brain = mg_brain($pdo)['strategies'];
    $brain = is_object($brain) ? (array) $brain : $brain;
    $fm = tiers_fullmarket();
    $ids = array_unique(array_merge(array_keys($fm), array_keys($meta['bt'] ?? []), array_keys($brain), array_keys($meta['overrides'] ?? [])));
    $out = [];
    foreach ($ids as $id) {
        if ($id === '' || $id[0] === '_') continue;          // verdict / watchlist calls are not strategies
        $appBt = $meta['bt'][$id] ?? null;
        $f = $fm[$id] ?? null;
        // Full-market test first; the in-app back-test only for strategies the full-market test didn't cover
        $bt = $f ?? $appBt;
        // Re-judged with today's rules each time, so a rule change applies without a new back-test
        $btTier = $f ? tier_from_backtest($f, null) : ($appBt && isset($appBt['n']) ? tier_from_backtest($appBt, $appBt['tier'] ?? null) : ($appBt['tier'] ?? 'unproven'));
        $live = $brain[$id]['buckets']['src:live'] ?? null;
        $tier = $btTier; $why = $f ? TIERS_FM_NOTE : ($appBt ? 'back-test' : 'no back-test record');
        if ($live) {
            $n = (int) $live['trades']; $avg = (float) $live['avgR'];
            if ($n >= 30 && $avg <= -0.10 && $tier !== 'unproven') { $tier = tier_step($tier, -1); $why = sprintf('moved down: live %+.2fR over %d trades', $avg, $n); }
            elseif ($n >= 50 && $avg >= 0.15 && $tier !== 'proven') { $tier = tier_step($tier, 1); $why = sprintf('moved up: live %+.2fR over %d trades', $avg, $n); }
        }
        $ov = $meta['overrides'][$id] ?? null;
        if ($ov) { $tier = $ov; $why = 'set by hand'; }
        $out[$id] = [
            'tier' => $tier, 'btTier' => $btTier, 'override' => $ov, 'why' => $why,
            'name' => $appBt['name'] ?? ($brain[$id]['name'] ?? $id),
            'bt' => $bt ? array_intersect_key($bt, array_flip(['n', 'avg', 'yearsPos', 'years', 'recent'])) : null,
            'appBt' => $appBt && isset($appBt['n']) ? array_intersect_key($appBt, array_flip(['n', 'avg', 'yearsPos', 'years'])) : null,
            'source' => $f ? 'fullmarket' : 'app',
            'live' => $live ? ['n' => (int) $live['trades'], 'avg' => (float) $live['avgR']] : null,
        ];
    }
    return $out;
}

function tiers_reply(PDO $pdo, array $meta, array $extra = []): void {
    mm_json(200, $extra + [
        'tiers' => (object) tiers_effective($pdo, $meta),
        'backtestAt' => $meta['backtestAt'] ?? null, 'cfg' => $meta['cfg'] ?? null,
        'history' => array_slice($meta['history'] ?? [], 0, 12),
    ]);
}

$action = (string) ($_GET['action'] ?? '');
try {
    $user = mm_require_user();
    $pdo = mm_db();

    if ($action === 'get') tiers_reply($pdo, tiers_meta($pdo));

    $body = mm_require_post(1024 * 1024);
    mm_require_admin();
    $meta = tiers_meta($pdo);

    if ($action === 'backtest') {
        $cfg = is_array($body['cfg'] ?? null) ? $body['cfg'] : [];
        $stats = is_array($body['stats'] ?? null) ? $body['stats'] : [];
        if (($cfg['style'] ?? '') !== 'swing' || (int) ($cfg['years'] ?? 0) < 3 || (int) ($cfg['symbols'] ?? 0) < 50 || !empty($cfg['cancelled']))
            mm_json(400, ['error' => 'Tiers only update from a complete swing back-test of 3+ years on 50+ stocks.']);
        if (!$stats || count($stats) > 200) mm_json(400, ['error' => 'No strategy results sent']);
        $bt = []; $changes = [];
        foreach ($stats as $s) {
            $id = substr((string) ($s['id'] ?? ''), 0, 64);
            if ($id === '' || $id[0] === '_' || !preg_match('/^[a-z0-9_]+$/i', $id)) continue;
            $years = 0; $pos = 0;
            foreach ((array) ($s['years'] ?? []) as $y) { if ((int) ($y['n'] ?? 0) >= 10) { $years++; if ((float) $y['avg'] > 0) $pos++; } }
            $row = ['name' => substr((string) ($s['name'] ?? $id), 0, 120), 'n' => (int) ($s['n'] ?? 0), 'avg' => round((float) ($s['avg'] ?? 0), 3), 'yearsPos' => $pos, 'years' => $years];
            $prev = $meta['bt'][$id]['tier'] ?? null;
            $row['tier'] = tier_from_backtest($row, $prev);
            if (($prev ?? 'unproven') !== $row['tier']) $changes[] = ['id' => $id, 'name' => $row['name'], 'from' => $prev ?? 'unproven', 'to' => $row['tier']];
            $bt[$id] = $row;
        }
        $meta['bt'] = $bt;
        $meta['backtestAt'] = mm_now();
        $meta['cfg'] = ['style' => 'swing', 'years' => (int) $cfg['years'], 'symbols' => (int) $cfg['symbols']];
        array_unshift($meta['history'], ['at' => $meta['backtestAt'], 'kind' => 'backtest', 'changes' => $changes]);
        $meta['history'] = array_slice($meta['history'], 0, 24);
        mm_set_meta($pdo, 'tiers', $meta);
        tiers_reply($pdo, $meta, ['changes' => $changes]);
    }

    if ($action === 'override') {
        $id = substr((string) ($body['id'] ?? ''), 0, 64);
        $tier = (string) ($body['tier'] ?? '');
        if (!preg_match('/^[a-z0-9_]+$/i', $id)) mm_json(400, ['error' => 'Invalid strategy']);
        if ($tier !== '' && !in_array($tier, TIER_ORDER, true)) mm_json(400, ['error' => 'Invalid tier']);
        if ($tier === '') unset($meta['overrides'][$id]); else $meta['overrides'][$id] = $tier;
        array_unshift($meta['history'], ['at' => mm_now(), 'kind' => 'override', 'changes' => [['id' => $id, 'to' => $tier ?: 'automatic']]]);
        $meta['history'] = array_slice($meta['history'], 0, 24);
        mm_set_meta($pdo, 'tiers', $meta);
        tiers_reply($pdo, $meta);
    }

    mm_json(400, ['error' => 'Unknown action']);
} catch (Throwable $e) {
    error_log('MarketMind tiers error: ' . $e->getMessage());
    mm_json(500, ['error' => 'Server error. Check the PHP error log on the host.']);
}

<?php
// MarketMind AI — evening alerts (see lib/signals.php).
// GET  ?action=notify&nonce=…   (no login) process today's alerts file once; called by the evening GitHub job
// GET  ?action=mine              your evening alerts of the last 15 days (also processes a new file if needed)
// POST ?action=seen              mark them seen
// POST ?action=email { on }      evening alert emails on or off (on by default when your contact is an email)
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/stocks.php';
require __DIR__ . '/lib/signals.php';

$action = (string) ($_GET['action'] ?? '');
try {
    $pdo = mm_db();
    if ($action === 'notify') {
        $nonce = preg_replace('/[^a-f0-9]/', '', (string) ($_GET['nonce'] ?? ''));
        if (strlen($nonce) < 16) mm_json(400, ['error' => 'nonce needed']);
        mm_json(200, mm_signals_process($pdo, $nonce));
    }
    $u = mm_require_user(); $uid = (int) $u['id'];
    $get = function (string $k) use ($pdo, $uid) { $st = $pdo->prepare('SELECT value_json FROM user_settings WHERE user_id = ? AND setting_key = ?'); $st->execute([$uid, $k]); return json_decode((string) $st->fetchColumn(), true); };
    if ($action === 'mine') {
        try { mm_signals_process($pdo); } catch (Throwable $e) { error_log('MarketMind signals: ' . $e->getMessage()); }
        $log = $get('evening_alerts'); $h = $get('held_symbols');
        mm_json(200, ['days' => is_array($log) ? $log : [], 'email' => $get('evening_email') !== false, 'emailable' => (bool) filter_var($u['contact'] ?? '', FILTER_VALIDATE_EMAIL),
            'held' => is_array($h) ? ['d' => $h['d'] ?? null, 'n' => count($h['syms'] ?? [])] : null]);
    }
    $body = mm_require_post();
    if ($action === 'seen') {
        $log = $get('evening_alerts');
        if (is_array($log)) {
            foreach ($log as &$x) $x['seen'] = true; unset($x);
            $pdo->prepare("UPDATE user_settings SET value_json = ?, updated_at = ? WHERE user_id = ? AND setting_key = 'evening_alerts'")->execute([json_encode($log), mm_now(), $uid]);
        }
        mm_json(200, ['ok' => true]);
    }
    if ($action === 'email') {
        $pdo->prepare("DELETE FROM user_settings WHERE user_id = ? AND setting_key = 'evening_email'")->execute([$uid]);
        $pdo->prepare('INSERT INTO user_settings (user_id, setting_key, value_json, updated_at) VALUES (?, ?, ?, ?)')->execute([$uid, 'evening_email', json_encode(!empty($body['on'])), mm_now()]);
        mm_json(200, ['ok' => true]);
    }
    mm_json(400, ['error' => 'Unknown action']);
} catch (Throwable $e) {
    error_log('MarketMind signals.php: ' . $e->getMessage());
    mm_json(500, ['error' => 'Server error']);
}

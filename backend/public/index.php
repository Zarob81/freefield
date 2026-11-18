<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('Vary: Origin');

$origin = trim((string) ($_SERVER['HTTP_ORIGIN'] ?? ''));
$allowedOrigins = array_values(array_filter(array_map('trim', explode(',', cfg('FRONTEND_ORIGINS', '')))));
if ($origin !== '') {
    if (!in_array($origin, $allowedOrigins, true)) json_out(['error' => 'This website is not allowed to use the studio API.'], 403);
    header('Access-Control-Allow-Origin: ' . $origin);
}
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Max-Age: 600');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$path = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/';
$route = preg_replace('#^/api/?#', '', $path) ?? '';
$route = trim($route, '/');
$body = null;

try {
    if ($method === 'GET' && $route === 'health') {
        db()->query('SELECT 1');
        json_out(['status' => 'ok', 'service' => 'freefield-api']);
    }

    if ($method === 'GET' && $route === 'models') {
        [$status, $result] = zekron_request('GET', 'models');
        if ($status >= 400) json_out(['error' => 'The model catalog is temporarily unavailable.'], 502);
        json_out($result);
    }

    if ($method === 'POST' && $route === 'auth/login') {
        $body = request_json();
        $passcode = cfg('FREEFIELD_PASSCODE');
        if (strlen($passcode) < 12) json_out(['error' => 'Studio access is not configured.'], 503);
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
        $ipHash = hash_hmac('sha256', $ip, token_secret());
        $pdo = db();
        $check = $pdo->prepare('SELECT attempts, window_started_at, blocked_until FROM auth_attempts WHERE ip_hash = ?');
        $check->execute([$ipHash]);
        $attempt = $check->fetch();
        $now = time();
        if ($attempt && !empty($attempt['blocked_until']) && strtotime((string) $attempt['blocked_until']) > $now) {
            json_out(['error' => 'Too many attempts. Wait a little and try again.'], 429);
        }
        $provided = is_string($body['passcode'] ?? null) ? $body['passcode'] : '';
        if (!hash_equals($passcode, $provided)) {
            $withinWindow = $attempt && strtotime((string) $attempt['window_started_at']) > $now - 900;
            $attempts = $withinWindow ? (int) $attempt['attempts'] + 1 : 1;
            $window = $withinWindow ? (string) $attempt['window_started_at'] : gmdate('Y-m-d H:i:s');
            $blocked = $attempts >= 8 ? gmdate('Y-m-d H:i:s', $now + 900) : null;
            $stmt = $pdo->prepare('INSERT INTO auth_attempts (ip_hash, attempts, window_started_at, blocked_until) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE attempts = VALUES(attempts), window_started_at = VALUES(window_started_at), blocked_until = VALUES(blocked_until)');
            $stmt->execute([$ipHash, $attempts, $window, $blocked]);
            json_out(['error' => $blocked ? 'Too many attempts. Wait 15 minutes and try again.' : 'That access code is not correct.'], $blocked ? 429 : 401);
        }
        $pdo->prepare('DELETE FROM auth_attempts WHERE ip_hash = ?')->execute([$ipHash]);
        // One owner behind the passcode uses one shared history across token refreshes and devices.
        $sid = substr(hash_hmac('sha256', 'freefield-owner', token_secret()), 0, 32);
        $token = sign_token(['sid' => $sid, 'exp' => $now + 43200]);
        json_out(['token' => $token, 'expires_at' => gmdate(DATE_ATOM, $now + 43200)]);
    }

    if ($method === 'GET' && $route === 'auth/me') {
        $claims = current_claims();
        if (!$claims) json_out(['authenticated' => false], 401);
        json_out(['authenticated' => true, 'expires_at' => gmdate(DATE_ATOM, (int) $claims['exp'])]);
    }

    if ($method === 'POST' && $route === 'quote') {
        require_claims();
        $body = request_json();
        $model = limited_text($body['model'] ?? null, 190, 'Model');
        $input = $body['input'] ?? null;
        if (!is_array($input) || $input === [] || array_is_list($input)) json_out(['error' => 'Add generation inputs before requesting an estimate.'], 422);
        $prompt = $input['prompt'] ?? null;
        if ($prompt !== null && (!is_string($prompt) || mb_len($prompt) > 4000)) json_out(['error' => 'Prompt must be under 4,000 characters.'], 422);
        [$status, $result] = zekron_request('POST', 'tasks', ['model' => $model, 'input' => $input, 'dry_run' => true], true);
        if ($status >= 400) json_out(['error' => upstream_message($result, 'Could not estimate this generation.')], $status === 402 ? 402 : 422);
        json_out($result);
    }

    if ($method === 'POST' && $route === 'generations') {
        $claims = require_claims();
        $body = request_json();
        $model = limited_text($body['model'] ?? null, 190, 'Model');
        $input = $body['input'] ?? null;
        if (!is_array($input) || $input === [] || array_is_list($input)) json_out(['error' => 'Add generation inputs before continuing.'], 422);
        $prompt = $input['prompt'] ?? '';
        if (!is_string($prompt) || mb_len($prompt) > 4000) json_out(['error' => 'Prompt must be under 4,000 characters.'], 422);
        $maxCost = $body['max_cost_usd'] ?? null;
        if (!is_numeric($maxCost) || !is_finite((float) $maxCost) || (float) $maxCost < 0) {
            json_out(['error' => 'Get an estimate before starting the generation.'], 422);
        }
        $maxCost = (float) $maxCost;
        $appId = is_string($body['app_id'] ?? null) ? substr($body['app_id'], 0, 100) : null;
        [$quoteStatus, $quote] = zekron_request('POST', 'tasks', ['model' => $model, 'input' => $input, 'dry_run' => true], true);
        if ($quoteStatus >= 400) json_out(['error' => upstream_message($quote, 'Could not confirm the estimate.')], $quoteStatus === 402 ? 402 : 422);
        $quoteData = is_array($quote['data'] ?? null) ? $quote['data'] : $quote;
        $estimated = $quoteData['cost'] ?? $quoteData['estimated_cost_usd'] ?? $quoteData['cost_usd'] ?? null;
        if (!is_numeric($estimated)) json_out(['error' => 'The model did not return a price estimate. This generation was not started.'], 422);
        if ((float) $estimated > $maxCost + 0.000001) json_out(['error' => 'The estimate changed. Request a new estimate before continuing.'], 409);

        $pdo = db();
        $sid = (string) $claims['sid'];
        $id = bin2hex(random_bytes(16));
        $dailyMax = max(1, (int) cfg('FREEFIELD_MAX_RUNS_PER_DAY', '25'));
        $activeMax = max(1, (int) cfg('FREEFIELD_MAX_ACTIVE', '3'));
        $today = gmdate('Y-m-d');
        $pdo->beginTransaction();
        try {
            $pdo->prepare('INSERT INTO daily_limits (session_id, utc_day, run_count) VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE run_count = run_count')->execute([$sid, $today]);
            $slot = $pdo->prepare('SELECT run_count FROM daily_limits WHERE session_id = ? AND utc_day = ? FOR UPDATE');
            $slot->execute([$sid, $today]);
            $used = (int) ($slot->fetchColumn() ?: 0);
            if ($used >= $dailyMax) {
                $pdo->rollBack();
                json_out(['error' => 'The daily generation limit has been reached. Try again tomorrow.'], 429);
            }
            $active = $pdo->prepare("SELECT COUNT(*) FROM generations WHERE session_id = ? AND status IN ('queued','pending','processing')");
            $active->execute([$sid]);
            if ((int) $active->fetchColumn() >= $activeMax) {
                $pdo->rollBack();
                json_out(['error' => 'There are already several generations in progress. Wait for one to finish.'], 429);
            }
            $pdo->prepare('UPDATE daily_limits SET run_count = run_count + 1 WHERE session_id = ? AND utc_day = ?')->execute([$sid, $today]);
            $insert = $pdo->prepare('INSERT INTO generations (id, session_id, app_id, model_slug, prompt, request_json, status, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            $insert->execute([$id, $sid, $appId, $model, $prompt, json_encode($input, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), 'pending', (float) $estimated]);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }

        try {
            [$status, $result] = zekron_request('POST', 'tasks', [
                'model' => $model,
                'input' => $input,
                'max_cost_usd' => $maxCost,
            ], true);
            if ($status >= 400) throw new RuntimeException(upstream_message($result, 'The generation could not be started.'));
            $data = is_array($result['data'] ?? null) ? $result['data'] : $result;
            $providerId = $data['id'] ?? $data['task_id'] ?? null;
            if (!is_string($providerId) || $providerId === '') throw new RuntimeException('The generation service returned no task ID.');
            $remoteStatus = normalize_status((string) ($data['status'] ?? 'processing'));
            $stmt = $pdo->prepare('UPDATE generations SET provider_task_id = ?, status = ?, result_json = ? WHERE id = ? AND session_id = ?');
            $stmt->execute([$providerId, $remoteStatus, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $id, $sid]);
            json_out(['data' => generation_row($pdo, $id, $sid)], 202);
        } catch (Throwable $error) {
            $safeMessage = mb_substr($error->getMessage(), 0, 300);
            $stmt = $pdo->prepare("UPDATE generations SET status = 'failed', error_message = ? WHERE id = ? AND session_id = ?");
            $stmt->execute([$safeMessage, $id, $sid]);
            json_out(['error' => $safeMessage], 502);
        }
    }

    if ($method === 'GET' && $route === 'generations') {
        $claims = require_claims();
        $limit = min(50, max(1, (int) ($_GET['limit'] ?? 20)));
        $stmt = db()->prepare('SELECT id, app_id, model_slug, prompt, status, estimated_cost_usd, result_json, error_message, created_at, updated_at FROM generations WHERE session_id = ? ORDER BY created_at DESC LIMIT ?');
        $stmt->bindValue(1, (string) $claims['sid']);
        $stmt->bindValue(2, $limit, PDO::PARAM_INT);
        $stmt->execute();
        $rows = array_map('shape_generation', $stmt->fetchAll());
        json_out(['data' => $rows]);
    }

    if ($method === 'GET' && preg_match('#^generations/([a-f0-9]{32})$#', $route, $match)) {
        $claims = require_claims();
        $pdo = db();
        $row = generation_row($pdo, $match[1], (string) $claims['sid']);
        if (!$row) json_out(['error' => 'Generation not found.'], 404);
        if (in_array($row['status'], ['pending', 'queued', 'processing'], true) && $row['provider_task_id']) {
            try {
                [$status, $result] = zekron_request('GET', 'tasks/' . rawurlencode($row['provider_task_id']), null, true);
                if ($status < 400) {
                    $remote = is_array($result['data'] ?? null) ? $result['data'] : $result;
                    $remoteStatus = normalize_status((string) ($remote['status'] ?? $row['status']));
                    $stmt = $pdo->prepare('UPDATE generations SET status = ?, result_json = ?, error_message = ? WHERE id = ? AND session_id = ?');
                    $stmt->execute([$remoteStatus, json_encode($remote, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $remoteStatus === 'failed' ? mb_substr((string) ($remote['error'] ?? $remote['message'] ?? 'Generation failed.'), 0, 300) : null, $row['id'], $claims['sid']]);
                    $row = generation_row($pdo, $row['id'], (string) $claims['sid']) ?: $row;
                }
            } catch (Throwable) {
                // A temporary poll error leaves the last known state intact.
            }
        }
        json_out(['data' => $row]);
    }

    if ($method === 'POST' && $route === 'uploads') {
        $claims = require_claims();
        if (!isset($_FILES['file']) || !is_array($_FILES['file'])) json_out(['error' => 'Choose a media file first.'], 422);
        $file = $_FILES['file'];
        if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file((string) $file['tmp_name'])) json_out(['error' => 'The media upload did not finish.'], 422);
        $bytes = (int) ($file['size'] ?? 0);
        if ($bytes < 1 || $bytes > 25 * 1024 * 1024) json_out(['error' => 'Media files must be 25 MB or smaller.'], 413);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file((string) $file['tmp_name']) ?: '';
        $extensions = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif', 'video/mp4' => 'mp4', 'video/webm' => 'webm', 'audio/mpeg' => 'mp3', 'audio/wav' => 'wav', 'audio/x-wav' => 'wav', 'audio/mp4' => 'm4a', 'audio/ogg' => 'ogg'];
        if (!isset($extensions[$mime])) json_out(['error' => 'Use a JPG, PNG, WebP, GIF, MP4, WebM, MP3 or WAV file.'], 415);
        $id = bin2hex(random_bytes(16));
        $directory = dirname(__DIR__) . '/storage/uploads';
        if (!is_dir($directory) && !mkdir($directory, 0770, true) && !is_dir($directory)) json_out(['error' => 'Media storage is unavailable.'], 500);
        $target = $directory . '/' . $id . '.' . $extensions[$mime];
        if (!move_uploaded_file((string) $file['tmp_name'], $target)) json_out(['error' => 'Could not store the uploaded media.'], 500);
        try {
            $stmt = db()->prepare('INSERT INTO uploads (id, session_id, mime_type, file_extension, original_name, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())');
            $stmt->execute([$id, (string) $claims['sid'], $mime, $extensions[$mime], mb_substr(basename((string) $file['name']), 0, 180), $bytes]);
        } catch (Throwable $error) {
            @unlink($target);
            throw $error;
        }
        $expires = time() + 172800;
        json_out(['url' => make_upload_url($id, $expires), 'name' => basename((string) $file['name']), 'size' => $bytes]);
    }

    if ($method === 'GET' && preg_match('#^media/([a-f0-9]{32})$#', $route, $match)) {
        $id = $match[1];
        $expires = (int) ($_GET['expires'] ?? 0);
        $signature = (string) ($_GET['signature'] ?? '');
        $expected = hash_hmac('sha256', $id . '|' . $expires, token_secret());
        if ($expires < time() || $expires > time() + 172800 + 120 || !hash_equals($expected, $signature)) json_out(['error' => 'Media link expired.'], 404);
        $stmt = db()->prepare('SELECT mime_type, file_extension FROM uploads WHERE id = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY)');
        $stmt->execute([$id]);
        $upload = $stmt->fetch();
        if (!$upload) json_out(['error' => 'Media not found.'], 404);
        $file = dirname(__DIR__) . '/storage/uploads/' . $id . '.' . $upload['file_extension'];
        if (!is_file($file)) json_out(['error' => 'Media not found.'], 404);
        header('Content-Type: ' . $upload['mime_type']);
        header('Content-Length: ' . filesize($file));
        header('Cache-Control: private, max-age=3600');
        readfile($file);
        exit;
    }

    json_out(['error' => 'Route not found.'], 404);
} catch (Throwable $error) {
    error_log('[freefield-api] ' . $error->getMessage());
    json_out(['error' => 'The service could not complete that request.'], 500);
}

function mb_len(string $value): int
{
    return function_exists('mb_strlen') ? mb_strlen($value) : strlen($value);
}

function upstream_message(array $response, string $fallback): string
{
    $message = $response['data']['message'] ?? $response['error']['message'] ?? $response['message'] ?? $fallback;
    if (!is_string($message) || $message === '') return $fallback;
    $message = preg_replace('#https?://\S+#i', '', $message) ?? $message;
    return mb_substr(trim($message), 0, 300) ?: $fallback;
}

function normalize_status(string $status): string
{
    $status = strtolower(trim($status));
    if (in_array($status, ['success', 'succeeded', 'complete', 'completed', 'done'], true)) return 'success';
    if (in_array($status, ['failed', 'error', 'cancelled', 'canceled'], true)) return 'failed';
    if ($status === 'queued') return 'queued';
    return 'processing';
}

function shape_generation(array $row): array
{
    $result = json_decode((string) ($row['result_json'] ?? ''), true);
    $request = json_decode((string) ($row['request_json'] ?? ''), true);
    return [
        'id' => $row['id'],
        'app_id' => $row['app_id'] ?? null,
        'model' => $row['model_slug'],
        'prompt' => $row['prompt'],
        'status' => $row['status'],
        'estimated_cost_usd' => isset($row['estimated_cost_usd']) ? (float) $row['estimated_cost_usd'] : null,
        'request' => is_array($request) ? $request : null,
        'result' => is_array($result) ? $result : null,
        'error' => $row['error_message'] ?? null,
        'created_at' => $row['created_at'] ?? null,
        'updated_at' => $row['updated_at'] ?? null,
        'provider_task_id' => $row['provider_task_id'] ?? null,
    ];
}

function generation_row(PDO $pdo, string $id, string $sessionId): ?array
{
    $stmt = $pdo->prepare('SELECT id, session_id, app_id, model_slug, prompt, request_json, provider_task_id, status, estimated_cost_usd, result_json, error_message, created_at, updated_at FROM generations WHERE id = ? AND session_id = ? LIMIT 1');
    $stmt->execute([$id, $sessionId]);
    $row = $stmt->fetch();
    return $row ? shape_generation($row) : null;
}

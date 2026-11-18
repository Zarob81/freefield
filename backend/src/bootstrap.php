<?php
declare(strict_types=1);

const PROJECT_ROOT = __DIR__ . '/../../..';

function load_env_file(): void
{
    $file = dirname(__DIR__) . '/.env';
    if (!is_file($file) || !is_readable($file)) return;
    foreach (file($file, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) continue;
        if (str_starts_with($line, 'export ')) $line = substr($line, 7);
        $parts = explode('=', $line, 2);
        if (count($parts) !== 2) continue;
        $key = trim($parts[0]);
        $value = trim($parts[1]);
        if ($key === '' || getenv($key) !== false) continue;
        if (strlen($value) >= 2 && (($value[0] === '"' && str_ends_with($value, '"')) || ($value[0] === "'" && str_ends_with($value, "'")))) {
            $value = substr($value, 1, -1);
        }
        $_ENV[$key] = $value;
        putenv($key . '=' . $value);
    }
}

load_env_file();

function cfg(string $key, string $fallback = ''): string
{
    $value = $_ENV[$key] ?? getenv($key);
    return $value === false || $value === null ? $fallback : (string) $value;
}

function json_out(array $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function request_json(): array
{
    $raw = file_get_contents('php://input') ?: '';
    if ($raw === '') return [];
    try {
        $value = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        json_out(['error' => 'Request body must be valid JSON.'], 400);
    }
    return is_array($value) ? $value : [];
}

function db(): PDO
{
    static $pdo;
    if ($pdo instanceof PDO) return $pdo;
    $host = cfg('DB_HOST', '127.0.0.1');
    $port = cfg('DB_PORT', '3306');
    $name = cfg('DB_NAME');
    $user = cfg('DB_USER');
    $pass = cfg('DB_PASSWORD');
    if ($name === '' || $user === '') throw new RuntimeException('Database settings are incomplete.');
    $pdo = new PDO("mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $pdo;
}

function api_key(): string
{
    $key = trim(cfg('ZEKRON_API_KEY'));
    if ($key === '') json_out(['error' => 'Generation service is not configured.'], 503);
    return $key;
}

/** @return array{0:int,1:array} */
function zekron_request(string $method, string $path, ?array $body = null, bool $needsKey = false): array
{
    $base = rtrim(cfg('ZEKRON_API_BASE_URL', 'https://api.zekron.tech/api/v1'), '/');
    if (!preg_match('#^https://[a-z0-9.-]+(?::[0-9]+)?(?:/[a-zA-Z0-9/_-]*)?$#i', $base)) {
        throw new RuntimeException('Zekron API base URL is invalid.');
    }
    $url = $base . '/' . ltrim($path, '/');
    $headers = ['Accept: application/json'];
    $key = trim(cfg('ZEKRON_API_KEY'));
    if ($needsKey) $key = api_key();
    if ($key !== '') $headers[] = 'Authorization: Bearer ' . $key;
    if ($body !== null) $headers[] = 'Content-Type: application/json';
    $handle = curl_init($url);
    if ($handle === false) throw new RuntimeException('Could not start the API request.');
    curl_setopt_array($handle, [
        CURLOPT_CUSTOMREQUEST => strtoupper($method),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 12,
        CURLOPT_TIMEOUT => 120,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_POSTFIELDS => $body === null ? null : json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
    ]);
    $raw = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    $error = curl_error($handle);
    curl_close($handle);
    if ($raw === false) throw new RuntimeException($error !== '' ? 'Could not reach the generation service.' : 'Generation request failed.');
    $decoded = json_decode((string) $raw, true);
    return [$status, is_array($decoded) ? $decoded : ['raw' => substr((string) $raw, 0, 4000)]];
}

function bearer_token(): string
{
    $header = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    if ($header === '' && function_exists('getallheaders')) {
        $headers = getallheaders();
        $header = (string) ($headers['Authorization'] ?? $headers['authorization'] ?? '');
    }
    return preg_match('/^Bearer\s+(.+)$/i', $header, $match) ? trim($match[1]) : '';
}

function token_secret(): string
{
    $secret = cfg('FREEFIELD_SESSION_SECRET');
    if (strlen($secret) < 32) json_out(['error' => 'Studio access is not configured.'], 503);
    return $secret;
}

function sign_token(array $claims): string
{
    $payload = rtrim(strtr(base64_encode(json_encode($claims, JSON_UNESCAPED_SLASHES)), '+/', '-_'), '=');
    return $payload . '.' . hash_hmac('sha256', $payload, token_secret());
}

function current_claims(): ?array
{
    $parts = explode('.', bearer_token(), 2);
    if (count($parts) !== 2 || $parts[0] === '') return null;
    [$payload, $signature] = $parts;
    if (!hash_equals(hash_hmac('sha256', $payload, token_secret()), $signature)) return null;
    $decoded = base64_decode(strtr($payload, '-_', '+/'), true);
    $claims = $decoded === false ? null : json_decode($decoded, true);
    if (!is_array($claims) || !is_string($claims['sid'] ?? null) || (int) ($claims['exp'] ?? 0) < time()) return null;
    return $claims;
}

function require_claims(): array
{
    $claims = current_claims();
    if (!$claims) json_out(['error' => 'Sign in to use the studio.'], 401);
    return $claims;
}

function limited_text(mixed $value, int $max, string $label): string
{
    if (!is_string($value)) json_out(['error' => "{$label} must be text."], 422);
    $value = trim($value);
    $length = function_exists('mb_strlen') ? mb_strlen($value) : strlen($value);
    if ($value === '' || $length > $max) json_out(['error' => "{$label} is required and must be under {$max} characters."], 422);
    return $value;
}

function make_upload_url(string $id, int $expires): string
{
    $base = rtrim(cfg('APP_URL'), '/');
    if ($base === '') json_out(['error' => 'APP_URL must be set before media uploads are enabled.'], 503);
    $signature = hash_hmac('sha256', $id . '|' . $expires, token_secret());
    return $base . '/api/media/' . rawurlencode($id) . '?expires=' . $expires . '&signature=' . $signature;
}


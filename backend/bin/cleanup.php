<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/bootstrap.php';

$pdo = db();
$stmt = $pdo->query("SELECT id, file_extension FROM uploads WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY)");
$directory = dirname(__DIR__) . '/storage/uploads';
foreach ($stmt->fetchAll() as $row) {
    $id = (string) $row['id'];
    $extension = (string) $row['file_extension'];
    if (preg_match('/^[a-f0-9]{32}$/', $id) && preg_match('/^[a-z0-9]{1,12}$/', $extension)) {
        @unlink($directory . '/' . $id . '.' . $extension);
    }
}
$pdo->exec("DELETE FROM uploads WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY)");
$pdo->exec("DELETE FROM auth_attempts WHERE updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 DAY)");
$pdo->exec("DELETE FROM daily_limits WHERE utc_day < DATE_SUB(UTC_DATE(), INTERVAL 90 DAY)");
fwrite(STDOUT, "Freefield cleanup complete.\n");

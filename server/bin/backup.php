<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

$keep = 14;
if ($argc !== 1) {
    $requested = substr($argv[1], strlen('--keep='));
    $keep = filter_var($requested, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($argc !== 2 || !str_starts_with($argv[1], '--keep=') || $keep === false) {
        fwrite(STDERR, "Usage: php backup.php [--keep=N]\n");
        exit(1);
    }
}

$dbPath = getenv('SCRAPBOOK_DB_PATH');
if ($dbPath === false || $dbPath === '') {
    $dbPath = __DIR__ . '/../private/scrapbook.sqlite3';
}
if (!is_file($dbPath)) {
    fwrite(STDERR, "Database file not found: $dbPath\n");
    exit(1);
}

umask(0077);
$directory = dirname($dbPath) . '/backups';
$temporary = null;
$status = 0;

try {
    if (!is_dir($directory) && !@mkdir($directory, 0700) && !is_dir($directory)) {
        throw new RuntimeException("Could not create directory: $directory");
    }
    $lock = fopen($directory . '/.backup.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        throw new RuntimeException("Could not lock directory: $directory");
    }

    $timezone = new DateTimeZone('Asia/Tokyo');
    do {
        $timestamp = (new DateTimeImmutable('now', $timezone))->format('Ymd-His');
        $path = "$directory/scrapbook-$timestamp.sqlite3";
        if (!file_exists($path) && !is_link($path)) {
            break;
        }
        usleep(100000);
    } while (true);

    $temporary = tempnam($directory, '.snapshot-');
    if ($temporary === false) {
        throw new RuntimeException("Could not create a temporary snapshot in: $directory");
    }

    $db = new PDO('sqlite:' . $dbPath);
    $db->exec('PRAGMA busy_timeout = 5000');
    $snapshot = $db->prepare('VACUUM INTO ?');
    $snapshot->execute([$temporary]);
    if (!rename($temporary, $path)) {
        throw new RuntimeException("Could not publish snapshot: $path");
    }
    $temporary = null;

    $entries = scandir($directory, SCANDIR_SORT_DESCENDING);
    if ($entries === false) {
        throw new RuntimeException("Could not list snapshots in: $directory");
    }
    $backups = array_values(array_filter($entries, static function (string $name) use ($directory): bool {
        return fnmatch('scrapbook-*.sqlite3', $name) && is_file("$directory/$name");
    }));
    foreach (array_slice($backups, $keep) as $name) {
        if (!unlink("$directory/$name")) {
            throw new RuntimeException("Could not delete old snapshot: $directory/$name");
        }
    }

    echo $path, PHP_EOL, min(count($backups), $keep), PHP_EOL;
} catch (Throwable $error) {
    fwrite(STDERR, 'Backup failed: ' . $error->getMessage() . PHP_EOL);
    $status = 1;
} finally {
    if (is_string($temporary) && is_file($temporary)) {
        unlink($temporary);
    }
    if (isset($lock) && is_resource($lock)) {
        fclose($lock);
    }
}

exit($status);

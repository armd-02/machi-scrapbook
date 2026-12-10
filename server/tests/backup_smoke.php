<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

function checkBackup(string $description, bool $condition): void
{
    if (!$condition) {
        throw new RuntimeException($description);
    }
    echo "PASS: $description\n";
}

function runBackup(string $dbPath): array
{
    putenv('SCRAPBOOK_DB_PATH=' . $dbPath);
    $command = escapeshellarg(PHP_BINARY) . ' -n '
        . escapeshellarg(__DIR__ . '/../bin/backup.php') . ' --keep=3 2>&1';
    exec($command, $output, $status);
    return [$status, $output];
}

$directory = sys_get_temp_dir() . '/scrapbook backup ' . bin2hex(random_bytes(8));
$previousDbPath = getenv('SCRAPBOOK_DB_PATH');
$status = 0;
$checks = 0;

try {
    if (!mkdir($directory, 0700)) {
        throw new RuntimeException('一時ディレクトリを作成できませんでした。');
    }
    $dbPath = $directory . '/source.sqlite3';
    $source = new PDO('sqlite:' . $dbPath);
    $source->exec('PRAGMA journal_mode = WAL');
    $source->exec('CREATE TABLE memos (body TEXT NOT NULL)');
    $source->exec("INSERT INTO memos VALUES ('backup smoke')");

    $paths = [];
    for ($run = 1; $run <= 4; $run++) {
        [$code, $output] = runBackup($dbPath);
        checkBackup("バックアップ $run 回目が成功する", $code === 0 && count($output) === 2
            && $output[1] === (string) min($run, 3));
        $checks++;
        $paths[] = $output[0];
    }
    $backup = new PDO('sqlite:' . $paths[3]);
    checkBackup('スナップショットから WAL に書き込んだデータを読める',
        $backup->query('SELECT body FROM memos')->fetchColumn() === 'backup smoke');
    $checks++;
    $backup = null;
    $source = null;

    checkBackup('4回実行すると古い1件が削除され、新しい3件だけ残る',
        glob($directory . '/backups/scrapbook-*.sqlite3') === array_slice($paths, 1));
    $checks++;

    mkdir($directory . '/missing', 0700);
    [$code, $output] = runBackup($directory . '/missing/source.sqlite3');
    checkBackup('DB が無い場合は exit 1 となり、バックアップを作らない',
        $code === 1 && str_contains(implode("\n", $output), 'Database file not found')
        && !is_dir($directory . '/missing/backups'));
    $checks++;
    echo "ALL PASS ($checks checks)\n";
} catch (Throwable $error) {
    fwrite(STDERR, 'FAIL: ' . $error->getMessage() . PHP_EOL);
    $status = 1;
} finally {
    putenv($previousDbPath === false ? 'SCRAPBOOK_DB_PATH' : 'SCRAPBOOK_DB_PATH=' . $previousDbPath);
    unset($backup, $source);
    if (is_dir($directory)) {
        $files = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
            RecursiveIteratorIterator::CHILD_FIRST
        );
        foreach ($files as $file) {
            $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
        }
        rmdir($directory);
    }
}

exit($status);

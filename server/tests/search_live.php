<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../lib/SearchService.php';

try {
    $result = searchFacilities([
        'bbox' => ['south' => 34.700, 'west' => 135.493, 'north' => 34.705, 'east' => 135.502],
        'categoryId' => $argv[1] ?? 'cafe',
    ]);
    if ($result['meta']['count'] === 0) {
        throw new RuntimeException('指定範囲に施設が見つからず、結果の形を確認できませんでした。');
    }
    echo json_encode($result, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), PHP_EOL;
} catch (Throwable $error) {
    fwrite(STDERR, $error->getMessage() . PHP_EOL);
    exit(1);
}

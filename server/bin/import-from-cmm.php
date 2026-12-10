<?php
/**
 * CMM → SQLite 初期インポート（CLI 専用）。
 *
 * CMM 上の既存投稿（activities.php）を取得し、ユーザー・冊子・メモを ScrapbookDb へ upsert する。
 * - 冪等: 2回実行しても冊子・メモが増えない（upsert の一意制約に任せる）
 * - 既存の説明文を上書きしない（upsertBook に description を渡さない）
 *
 * 実行:
 *   php server/bin/import-from-cmm.php --osm-id=1234 --display-name="名前" \
 *       [--source=<URLまたはファイルパス>] [--db=<パス>]
 *
 * 引数:
 *   --osm-id=<数値>         (必須) インポート対象の OSM ユーザー ID
 *   --display-name=<名前>   (必須) 表示名
 *   --source=<URLまたはファイルパス>  活動一覧の来源。既定は CMM の URL。
 *                                   ファイルパスならその JSON を読む（テスト用）
 *   --db=<パス>             SQLite DB パス。省略時は ScrapbookDb 既定
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

if (!class_exists(ScrapbookDb::class)) {
    $dbFile = __DIR__ . '/../lib/ScrapbookDb.php';
    if (!is_file($dbFile)) {
        fwrite(STDERR, "server/lib/ScrapbookDb.php が存在しません（DB 層が未実装です）。\n");
        exit(1);
    }
    require_once $dbFile;
}

const CMM_ACTIVITIES_URL = 'https://cmapmaker.openacrossbase.net/api/activities.php?app=machi-scrapbook';

/**
 * CLI 引数のパース。
 *
 * @return array{osm-id: string, display-name: string, source?: string, db?: string}
 */
function parseImportArgs(array $argv): array
{
    $args = [];
    foreach (array_slice($argv, 1) as $arg) {
        if (!preg_match('/^--([a-z][a-z0-9-]*)=(.*)$/', $arg, $m)) {
            throw new InvalidArgumentException("Unknown argument: {$arg}");
        }
        $args[$m[1]] = $m[2];
    }
    if (!isset($args['osm-id']) || !is_numeric($args['osm-id'])) {
        throw new InvalidArgumentException('--osm-id=<数値> は必須です');
    }
    if (!isset($args['display-name']) || $args['display-name'] === '') {
        throw new InvalidArgumentException('--display-name=<名前> は必須です');
    }
    return $args;
}

/**
 * 活動一覧を取得する。$source がファイルパスならその JSON を読み、それ以外は GET する。
 *
 * @return array 投稿配列
 * @throws RuntimeException 取得失敗・不正な JSON のとき
 */
function fetchActivities(string $source): array
{
    if (is_file($source)) {
        $json = (string) file_get_contents($source);
        $decoded = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($decoded)) {
            throw new RuntimeException("ソースは JSON 配列ではありません: {$source}");
        }
        return $decoded;
    }

    $context = stream_context_create(['http' => [
        'method' => 'GET',
        'header' => 'Accept: application/json',
        'ignore_errors' => true,
        'timeout' => 30,
    ]]);
    $response = @file_get_contents($source, false, $context);
    $headers = function_exists('http_get_last_response_headers')
        ? http_get_last_response_headers() : ($http_response_header ?? []);
    $status = 0;
    if (isset($headers[0]) && preg_match('#^HTTP/\S+\s(\d+)#', $headers[0], $m)) {
        $status = (int) $m[1];
    }
    if ($response === false || $status < 200 || $status >= 300) {
        throw new RuntimeException("活動一覧の取得に失敗しました: {$source}");
    }
    $decoded = json_decode((string) $response, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($decoded)) {
        throw new RuntimeException("活動一覧は JSON 配列ではありません: {$source}");
    }
    return $decoded;
}

/**
 * 投稿から book_key を導出する（決定的）。
 * - book_key があればそのまま
 * - book 名のみ → book 名の sha1 先頭12桁
 * - どちらも無い → 'default'
 */
function bookKeyFor(array $item): string
{
    if (is_string($item['book_key'] ?? null) && $item['book_key'] !== '') {
        return $item['book_key'];
    }
    if (is_string($item['book'] ?? null) && $item['book'] !== '') {
        return substr(hash('sha1', $item['book']), 0, 12);
    }
    return 'default';
}

/**
 * 冊子の name（'default' の場合は 'デフォルト'）。
 */
function bookNameFor(array $item, string $bookKey): string
{
    if ($bookKey === 'default') {
        return 'デフォルト';
    }
    return is_string($item['book'] ?? null) ? $item['book'] : '';
}

function toIntOrNull(mixed $value): ?int
{
    return is_numeric($value) ? (int) $value : null;
}

function toFloatOrNull(mixed $value): ?float
{
    return is_numeric($value) ? (float) $value : null;
}

/**
 * tags（JSON文字列）を tags_json として返す（配列ならその場でエンコード）。
 */
function toTagsJson(mixed $value): ?string
{
    if ($value === null) {
        return null;
    }
    if (is_string($value)) {
        return $value;
    }
    if (is_array($value)) {
        return json_encode($value, JSON_UNESCAPED_UNICODE);
    }
    return null;
}

/**
 * 活動一覧を DB にインポートする。
 *
 * @param array<string, string> $args parseImportArgs の結果
 * @return array{books: int, memos: int}
 */
function runImport(ScrapbookDb $db, array $args): array
{
    $activities = fetchActivities($args['source'] ?? CMM_ACTIVITIES_URL);
    $osmId = (int) $args['osm-id'];
    $db->upsertUser($osmId, (string) $args['display-name']);

    $bookIds = [];
    $memoCount = 0;
    foreach ($activities as $index => $item) {
        if (!is_array($item)) {
            throw new RuntimeException("活動一覧の{$index}番目がオブジェクトではありません");
        }
        $bookKey = bookKeyFor($item);
        if (!isset($bookIds[$bookKey])) {
            $row = $db->upsertBook($osmId, $bookKey, [
                // description は渡さない（既存の説明文を上書きしない）
                'name' => bookNameFor($item, $bookKey),
                'is_public' => 1,
            ]);
            $bookIds[$bookKey] = (int) $row['id'];
        }
        $db->upsertMemo($bookIds[$bookKey], (string) ($item['osmid'] ?? ''), [
            'name' => $item['name'] ?? null,
            'memo' => $item['memo'] ?? null,
            'rating' => toIntOrNull($item['rating'] ?? null),
            'tags_json' => toTagsJson($item['tags'] ?? null),
            'latitude' => toFloatOrNull($item['latitude'] ?? null),
            'longitude' => toFloatOrNull($item['longitude'] ?? null),
        ]);
        $memoCount++;
    }
    return ['books' => count($bookIds), 'memos' => $memoCount];
}

/**
 * CLI エントリポイント。終了コードを返す。
 */
function main(array $argv): int
{
    try {
        $args = parseImportArgs($argv);
        $db = new ScrapbookDb($args['db'] ?? null);
        $result = runImport($db, $args);
        echo "冊子数: {$result['books']}\n";
        echo "メモ数: {$result['memos']}\n";
        return 0;
    } catch (Throwable $e) {
        fwrite(STDERR, "インポートに失敗しました: {$e->getMessage()}\n");
        return 1;
    }
}

// 直接実行時のみ main を実行（テストから include するときは実行しない）
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? __FILE__) === __FILE__) {
    exit(main($argv));
}

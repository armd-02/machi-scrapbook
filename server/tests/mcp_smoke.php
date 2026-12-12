<?php
/**
 * MCP サーバーのスモークテスト。
 *
 * HTTP を経由させず、McpServer::handle() を直接呼び出して検証する。
 * ネットワークに依存しない（一時 DB と Overpass・Nominatim モックを使う）。
 *
 * 実行: php -n server/tests/mcp_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/ScrapbookDb.php';
require $serverDir . '/lib/McpServer.php';
require __DIR__ . '/SearchService.stub.php';

$taxonomy = json_decode((string) file_get_contents($serverDir . '/data/taxonomy.json'), true) ?: ['categories' => []];

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook-mcp-');
if ($dbPath === false) {
    throw new RuntimeException('一時 DB のファイルを作成できませんでした。');
}
register_shutdown_function(static function () use ($dbPath): void {
    foreach (['', '-wal', '-shm'] as $suffix) {
        if (is_file($dbPath . $suffix)) {
            unlink($dbPath . $suffix);
        }
    }
});
$db = new ScrapbookDb($dbPath);
$db->upsertUser(42, 'testuser');
$token = $db->createAuthToken(42);
$publicBook = $db->upsertBook(42, 'key-1', ['name' => 'テスト冊子']);
$otherBook = $db->upsertBook(42, 'key-2', ['name' => '別の冊子']);
$privateBook = $db->upsertBook(42, 'private', ['name' => '非公開冊子', 'is_public' => 0]);
$db->upsertMemo($publicBook['id'], 'node/1001', ['name' => 'カフェA', 'rating' => 4]);
$db->upsertMemo($publicBook['id'], 'node/1002', ['name' => '店B']);
$db->upsertMemo($otherBook['id'], 'way/2001', ['name' => '店C']);
$db->upsertMemo($privateBook['id'], 'node/1003', ['name' => '非公開の店']);
$deleted = $db->upsertMemo($publicBook['id'], 'node/1004', []);
$db->softDeleteMemo($deleted['id']);

$queries = [];
$tags = ['name' => 'カフェA', 'amenity' => 'cafe', 'custom' => '全タグを保存'];
$server = new McpServer($taxonomy, new SearchService(), $db, static function (string $query) use (&$queries, $tags): array {
    $queries[] = $query;
    return match ($query) {
        '[out:json][timeout:15];node(1001);out body center;' => ['elements' => [
            ['type' => 'node', 'id' => 1001, 'lat' => 35.678, 'lon' => 139.755, 'tags' => $tags],
        ]],
        '[out:json][timeout:15];way(2001);out body center;' => ['elements' => [
            ['type' => 'way', 'id' => 2001, 'center' => ['lat' => 35.68, 'lon' => 139.757], 'tags' => ['name' => '店C']],
        ]],
        default => throw new RuntimeException('Overpass に接続できませんでした。'),
    };
});

$failures = 0;
function check(string $name, bool $cond): void
{
    global $failures;
    if ($cond) {
        echo "PASS  $name\n";
    } else {
        $failures++;
        echo "FAIL  $name\n";
    }
}

/** tools/call の result.content[0].text を JSON デコードする */
function toolText(array $resp): mixed
{
    $content = $resp['result']['content'][0] ?? null;
    if (!is_array($content) || !isset($content['text'])) {
        return null;
    }
    return json_decode((string) $content['text'], true);
}

/* 1. initialize ---------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => ['protocolVersion' => '2025-06-18']]);
check('initialize: クライアントの protocolVersion を返す', ($resp['result']['protocolVersion'] ?? null) === '2025-06-18');
$capabilities = $resp['result']['capabilities'] ?? [];
check('initialize: capabilities.tools と resources が {}',
    json_encode($capabilities['tools'] ?? null) === '{}' && json_encode($capabilities['resources'] ?? null) === '{}');
check('initialize: MCP Apps 拡張の MIME type',
    ($capabilities['extensions']['io.modelcontextprotocol/ui']['mimeTypes'] ?? null) === ['text/html;profile=mcp-app']);
check('initialize: serverInfo', ($resp['result']['serverInfo'] ?? null) === ['name' => 'machi-scrapbook', 'version' => McpServer::SERVER_VERSION]);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => []]);
check('initialize: 未指定時はデフォルト protocolVersion', ($resp['result']['protocolVersion'] ?? null) === '2025-03-26');

/* 2. ping / 通知 ---------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 2, 'method' => 'ping']);
check('ping: result が {}', json_encode($resp['result'] ?? null) === '{}');
check('通知（id なし）は応答しない（null）', $server->handle(['jsonrpc' => '2.0', 'method' => 'notifications/initialized']) === null);

$mapUri = 'ui://machi-scrapbook/facility-map-v6';
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 21, 'method' => 'resources/list']);
$resources = $resp['result']['resources'] ?? [];
check('resources/list: 地図リソースが 1 件', array_column($resources, 'uri') === [$mapUri]);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 22, 'method' => 'resources/read', 'params' => ['uri' => $mapUri]]);
$view = $resp['result']['contents'][0] ?? [];
check('resources/read: MCP Apps の MIME type と完全な HTML',
    ($view['mimeType'] ?? null) === 'text/html;profile=mcp-app'
    && str_starts_with($view['text'] ?? '', '<!DOCTYPE html>')
    && str_ends_with($view['text'] ?? '', '</html>'));
$csp = $view['_meta']['ui']['csp'] ?? [];
check('resources/read: CDN・タイル・ワーカーを CSP に指定',
    ($csp['resourceDomains'] ?? null) === [
        'https://cdn.jsdelivr.net', 'https://tile.openstreetmap.jp', 'https://tile.openstreetmap.org', 'blob:',
    ] && ($csp['connectDomains'] ?? null) === ['https://tile.openstreetmap.jp']);
$legacy = $server->handle(['jsonrpc' => '2.0', 'id' => 24, 'method' => 'resources/read',
    'params' => ['uri' => 'ui://machi-scrapbook/facility-map-v5']]);
check('resources/read: v5 の別名は現行の地図を返す', ($legacy['result']['contents'][0] ?? null) === $view);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 23, 'method' => 'resources/read', 'params' => ['uri' => 'ui://unknown']]);
check('resources/read: 未知の URI はエラー', ($resp['error']['code'] ?? null) === -32002);

/* 3. tools/list ----------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 3, 'method' => 'tools/list']);
$tools = $resp['result']['tools'] ?? [];
check('tools/list: 4 道具', count($tools) === 4);
$names = array_column($tools, 'name');
sort($names);
check('tools/list: 道具名が一致', $names === ['add_to_book', 'list_categories', 'list_memos', 'search_facilities']);
$byName = array_column($tools, null, 'name');
$meta = $byName['search_facilities']['_meta'] ?? [];
check('tools/list: search_facilities に新旧の UI URI',
    ($meta['ui']['resourceUri'] ?? null) === $mapUri && ($meta['ui/resourceUri'] ?? null) === $mapUri);
foreach (['list_categories', 'search_facilities', 'list_memos'] as $readTool) {
    check("tools/list: $readTool に readOnlyHint", ($byName[$readTool]['annotations']['readOnlyHint'] ?? null) === true);
}
check('tools/list: 各道具に description と inputSchema', array_reduce($tools, function ($ok, $t) {
    return $ok && is_string($t['description'] ?? null) && isset($t['inputSchema']['type']);
}, true));

/* 4. list_categories ------------------------------------------------------ */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 4, 'method' => 'tools/call', 'params' => ['name' => 'list_categories']]);
$data = toolText($resp);
check('list_categories: isError が false', ($resp['result']['isError'] ?? null) === false);
check('list_categories: categories 件数が taxonomy と一致', count($data['categories'] ?? []) === count($taxonomy['categories'] ?? []));
check('list_categories: 最初の種別に id/label', isset($data['categories'][0]['id'], $data['categories'][0]['label']));
check('list_categories: groups がある', is_array($data['groups'] ?? null) && count($data['groups']) > 0);

/* 5. search_facilities ---------------------------------------------------- */
$bbox = ['south' => 35.676, 'west' => 139.754, 'north' => 35.68, 'east' => 139.758];
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 5, 'method' => 'tools/call', 'params' => ['name' => 'search_facilities', 'arguments' => ['bbox' => $bbox]]]);
$data = toolText($resp);
check('search(bbox): 6 件', ($data['total'] ?? null) === 6 && ($data['returned'] ?? null) === 6);
check('search: structuredContent が従来のテキスト JSON と一致',
    ($resp['result']['structuredContent'] ?? null) === $data);
$bboxCenter = $resp['result']['structuredContent']['center'] ?? [];
check('search(bbox): structuredContent.center は bbox の中心',
    isset($bboxCenter['lat'], $bboxCenter['lon'])
    && abs($bboxCenter['lat'] - 35.678) < 1e-9
    && abs($bboxCenter['lon'] - 139.756) < 1e-9);
foreach ([2 => 2, 0 => 1] as $limit => $returned) {
    $limited = $server->handle(['jsonrpc' => '2.0', 'id' => 5, 'method' => 'tools/call',
        'params' => ['name' => 'search_facilities', 'arguments' => ['bbox' => $bbox, 'limit' => $limit]]]);
    $limitedData = $limited['result']['structuredContent'] ?? [];
    check("search(limit=$limit): total=6、returned=$returned",
        ($limitedData['total'] ?? null) === 6 && ($limitedData['returned'] ?? null) === $returned
        && ($limitedData['facilities'] ?? null) === array_slice($data['facilities'], 0, $returned));
}

$first = $data['facilities'][0] ?? [];
check('search: 施設は name/label/lat/lon/distance_m/direction/attributes のみ', array_keys($first) === ['name', 'label', 'lat', 'lon', 'distance_m', 'direction', 'attributes']);
check('search: attributes に osmid が含まれる', ($first['attributes']['osmid'] ?? null) === 'node/1001');
check('search: attributes に tags 丸ごとではない（amenity 無し）', !array_key_exists('amenity', $first['attributes'] ?? []));

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 6, 'method' => 'tools/call', 'params' => ['name' => 'search_facilities', 'arguments' => ['bbox' => $bbox, 'keyword' => 'ラーメン']]]);
$data = toolText($resp);
check('search(keyword): ラーメンのみ 1 件', ($data['total'] ?? null) === 1 && ($data['facilities'][0]['name'] ?? null) === 'ラーメン きじ');

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 7, 'method' => 'tools/call', 'params' => ['name' => 'search_facilities', 'arguments' => ['bbox' => $bbox, 'wifi' => true]]]);
$data = toolText($resp);
check('search(wifi=true): 2 件（カフェ・図書館のみ）', ($data['total'] ?? null) === 2);

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 8, 'method' => 'tools/call', 'params' => ['name' => 'search_facilities', 'arguments' => ['lat' => 35.6784, 'lon' => 139.7553, 'radius_m' => 150]]]);
$data = toolText($resp);
check('search(近傍 150m): 3 件（カフェ・ラーメン・薬局）', ($data['total'] ?? null) === 3);
check('search(近傍): structuredContent.center は指定した座標',
    ($resp['result']['structuredContent']['center'] ?? null) === ['lat' => 35.6784, 'lon' => 139.7553]);

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 9, 'method' => 'tools/call', 'params' => ['name' => 'search_facilities', 'arguments' => ['keyword' => 'カフェ']]]);
check('search: 範囲指定なしは isError', ($resp['result']['isError'] ?? null) === true);

$searchProperties = $byName['search_facilities']['inputSchema']['properties'] ?? [];
foreach (['tactile_paving', 'barrier_only'] as $filter) {
    check("tools/list: $filter は boolean", ($searchProperties[$filter]['type'] ?? null) === 'boolean');
}
check('tools/list: place は文字列で案内文に地名指定を明記',
    ($searchProperties['place']['type'] ?? null) === 'string'
    && str_contains($byName['search_facilities']['description'], '駅名・地名の周辺を探す場合は座標を推測せず place に地名を渡すこと'));
$limitSchema = $searchProperties['limit'] ?? [];
check('tools/list: limit は整数、1〜50、省略時50',
    ($limitSchema['type'] ?? null) === 'integer' && ($limitSchema['minimum'] ?? null) === 1
    && ($limitSchema['maximum'] ?? null) === 50 && ($limitSchema['default'] ?? null) === 50);
$searchSpy = new class extends SearchService {
    public array $arguments = [];
    public array $facilities = [];

    public function searchFacilities(array $params): array
    {
        $this->arguments = $params;
        return $this->facilities;
    }
};
$filterServer = new McpServer($taxonomy, $searchSpy, $db);
$filterArgs = ['bbox' => $bbox, 'category_id' => 'cafe', 'tactile_paving' => true, 'barrier_only' => true];
$resp = $filterServer->handle(['jsonrpc' => '2.0', 'id' => 30, 'method' => 'tools/call',
    'params' => ['name' => 'search_facilities', 'arguments' => $filterArgs]]);
check('search: カフェとバリアフリーの絞り込み引数を検索サービスに渡す',
    $searchSpy->arguments === $filterArgs && (toolText($resp)['total'] ?? null) === 0);

function callTool(McpServer $server, string $name, array $arguments, ?string $token = null): array
{
    return $server->handle(['jsonrpc' => '2.0', 'id' => 10, 'method' => 'tools/call', 'params' => [
        'name' => $name, 'arguments' => $arguments,
    ]], $token);
}

$placeCenter = ['lat' => 34.837, 'lon' => 135.593];
$placeName = '摂津富田駅, 高槻市, 大阪府, 日本';
$placeServer = new McpServer($taxonomy, $searchSpy, $db,
    // 名前一致フォールバック（Overpass）もテストでは空応答に差し替え
    // （ネットワークに依存しない）
    fetchOverpass: static fn (string $query): array => ['elements' => []],
    fetchNominatim: static fn (string $place): array => $place === '摂津富田駅'
        ? [['lat' => '34.837', 'lon' => '135.593', 'display_name' => $placeName]]
        : []);
$placeArgs = ['place' => '摂津富田駅', 'category_id' => 'cafe'];
$resolved = callTool($placeServer, 'search_facilities', $placeArgs);
$resolvedData = $resolved['result']['structuredContent'] ?? [];
check('search(place): 解決した中心と display_name を返す',
    ($resolvedData['center'] ?? null) === $placeCenter && ($resolvedData['place_name'] ?? null) === $placeName);
check('search(place): 解決した座標と既定の半径1000mを検索に渡す',
    $searchSpy->arguments == $placeCenter + ['category_id' => 'cafe', 'radius_m' => 1000]);

callTool($placeServer, 'search_facilities', $placeArgs + ['lat' => 35, 'lon' => 139, 'bbox' => $bbox, 'radius_m' => 250]);
check('search(place): bbox と lat/lon より地名を優先し、指定の半径を渡す',
    $searchSpy->arguments == $placeCenter + ['category_id' => 'cafe', 'radius_m' => 250]);

$searchSpy->arguments = [];
$missing = callTool($placeServer, 'search_facilities', ['place' => '不明な駅', 'bbox' => $bbox]);
check('search(place): 解決できなければ検索せず isError と地名を返す',
    ($missing['result']['isError'] ?? null) === true
    && ($missing['result']['content'][0]['text'] ?? null) === '地名が見つかりません: 不明な駅'
    && $searchSpy->arguments === []);

/* (実測 2026-12-12) 名前一致チェック: Nominatim が无关な场所を返しても採用しない */
$wrongPlaceName = '大穴（日咩坂鐘乳穴）, 新見市, 岡山県, 日本';
$mismatchNominatim = static fn (string $place): array => [[
    'lat' => '34.85', 'lon' => '133.53', 'display_name' => $wrongPlaceName,
]];

// 1) 不一致候補は捨て、Overpass の名前検索フォールバックで同名施設の座標を使う
$fallbackQueries = [];
$fallbackServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$fallbackQueries): array {
        $fallbackQueries[] = $query;
        return ['elements' => [
            ['type' => 'node', 'id' => 9001, 'lat' => 33.5853, 'lon' => 130.3633, 'tags' => ['name' => '福岡大学']],
        ]];
    },
    fetchNominatim: $mismatchNominatim);
$searchSpy->arguments = [];
$fallbackData = callTool($fallbackServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe'])['result']['structuredContent'] ?? [];
check('search(place): 名前が合わない候補は捨て、Overpass の部分一致フォールバックで近い名前の施設を選ぶ',
    ($fallbackData['center'] ?? null) === ['lat' => 33.5853, 'lon' => 130.3633]
    && ($fallbackData['place_name'] ?? null) === '福岡大学'
    && count($fallbackQueries) === 1
    && str_contains($fallbackQueries[0], '"name"~"福岡大学"')
    && !str_contains($fallbackQueries[0], '"name"="福岡大学"')
    && $searchSpy->arguments == ['lat' => 33.5853, 'lon' => 130.3633, 'category_id' => 'cafe', 'radius_m' => 1000]);

// 2) 名前一致する候補があればそちらを採用する（Overpass は呼ばない）
$mixedServerOverpassCalls = 0;
$mixedServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$mixedServerOverpassCalls): array {
        $mixedServerOverpassCalls++;
        return ['elements' => []];
    },
    fetchNominatim: static fn (string $place): array => [
        ['lat' => '34.85', 'lon' => '133.53', 'display_name' => $wrongPlaceName],
        ['lat' => '33.5853', 'lon' => '130.3633', 'name' => '福岡大学',
         'display_name' => '福岡大学, 早良区, 福岡市, 福岡県, 日本'],
    ]);
$mixedData = callTool($mixedServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe'])['result']['structuredContent'] ?? [];
check('search(place): 名前一致する候補があればそれを採用し Overpass を呼ばない',
    ($mixedData['place_name'] ?? null) === '福岡大学, 早良区, 福岡市, 福岡県, 日本'
    && ($mixedData['center'] ?? null) === ['lat' => 33.5853, 'lon' => 130.3633]
    && $mixedServerOverpassCalls === 0);

// 3) 部分一致の複数ヒット時は前方一致・短い名前のものを選ぶ
// （本番実測 2026-12-12: name=福岡大学の要素が無い為、キャンパス名等から選ぶ）
$multiServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static fn (string $query): array => ['elements' => [
        ['type' => 'node', 'id' => 1, 'lat' => 1.0, 'lon' => 1.0, 'tags' => ['name' => '福岡大学医学部']],
        ['type' => 'node', 'id' => 2, 'lat' => 2.0, 'lon' => 2.0, 'tags' => ['name' => '九州福岡大学']],
        ['type' => 'node', 'id' => 3, 'lat' => 3.0, 'lon' => 3.0], // 名前なしは対象外
        ['type' => 'node', 'id' => 4, 'lat' => 4.0, 'lon' => 4.0, 'tags' => ['name' => '福岡大学本館']],
        ['type' => 'node', 'id' => 5, 'lat' => 5.0, 'lon' => 5.0, 'tags' => ['name' => '福岡大学']],
    ]],
    fetchNominatim: $mismatchNominatim);
$multiData = callTool($multiServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe'])['result']['structuredContent'] ?? [];
check('search(place): 複数ヒット時は前方一致・短い名前の候補を選ぶ',
    ($multiData['center'] ?? null) === ['lat' => 5.0, 'lon' => 5.0]);

// 3b) 検索語の正規表現エスケープとクォートエスケープを忘れない
$escapeQueries = [];
$escapeServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$escapeQueries): array {
        $escapeQueries[] = $query;
        return ['elements' => []];
    },
    fetchNominatim: $mismatchNominatim);
$escapeData = callTool($escapeServer, 'search_facilities', ['place' => '店(ア)＋*B?', 'category_id' => 'cafe']);
check('search(place): 検索語の正規表現メタ文字をエスケープして部分一致検索する',
    ($escapeData['result']['isError'] ?? null) === true
    && str_contains($escapeQueries[0] ?? '', '\\(ア\\)＋')
    && str_contains($escapeQueries[0] ?? '', '\\*B\\?'));

$quoteQueries = [];
$quoteServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$quoteQueries): array {
        $quoteQueries[] = $query;
        return ['elements' => []];
    },
    fetchNominatim: $mismatchNominatim);
callTool($quoteServer, 'search_facilities', ['place' => '店"ア"', 'category_id' => 'cafe']);
check('search(place): 検索語の引用符を Overpass QL 文字列としてエスケープする',
    str_contains($quoteQueries[0] ?? '', '"店\\"ア\\""'));

// 5) bbox分割（プロキシのspan制限対策: 実測 2026-12-12「bbox latitude span exceeds the configured limit」）
//    ヒットし無い場合はタイル全部（本土範囲 31–46N, 129–146E を 2°刻み = 8×9 = 72枚）を
//    順に検索し、各クエリのbboxスパンは 2° 以下
$tileQueries = [];
$tileServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$tileQueries): array {
        $tileQueries[] = $query;
        return ['elements' => []];
    },
    fetchNominatim: $mismatchNominatim);
$tileData = callTool($tileServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe']);
$tileSpansOk = true;
foreach ($tileQueries as $query) {
    if (!preg_match('/\(([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)\);/', $query, $m)) {
        $tileSpansOk = false;
        break;
    }
    if ((float) $m[3] - (float) $m[1] > 2 || (float) $m[4] - (float) $m[2] > 2) {
        $tileSpansOk = false;
        break;
    }
}
check('search(place): フォールバックはspan制限に収まるbboxタイルに分割して順に検索する',
    ($tileData['result']['isError'] ?? null) === true
    && count($tileQueries) === 72
    && $tileSpansOk);
//    最初のタイルは地理中心（名古屋付近）＝日本本土優先
$firstBoxOk = preg_match('/\(([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)\);/', $tileQueries[0] ?? '', $m) === 1
    && (float) $m[1] >= 33 && (float) $m[1] <= 37
    && (float) $m[2] >= 133 && (float) $m[2] <= 139;
check('search(place): タイルは日本本土（地理中心付近）から順に検索する', $firstBoxOk);

// 5b) エラー応答（errorキー）は候補なしと扱わず次のタイルへ進む
$errorSeen = false;
$errorServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$errorSeen): array {
        if (!$errorSeen) {
            $errorSeen = true;
            return ['error' => 'bbox latitude span exceeds the configured limit'];
        }
        return ['elements' => [
            ['type' => 'node', 'id' => 7, 'lat' => 33.5853, 'lon' => 130.3633, 'tags' => ['name' => '福岡大学']],
        ]];
    },
    fetchNominatim: $mismatchNominatim);
$errorData = callTool($errorServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe'])['result']['structuredContent'] ?? [];
check('search(place): Overpassのエラー応答は無視して次のタイルを続ける',
    ($errorData['center'] ?? null) === ['lat' => 33.5853, 'lon' => 130.3633]);

// 5c) タイルの取得が例外を投げても候補なしと扱わず次のタイルへ進む
$throwCount = 0;
$throwServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static function (string $query) use (&$throwCount): array {
        if ($throwCount++ === 0) {
            throw new RuntimeException('接続不可');
        }
        return ['elements' => [
            ['type' => 'node', 'id' => 8, 'lat' => 35.0, 'lon' => 136.0, 'tags' => ['name' => '福岡大学']],
        ]];
    },
    fetchNominatim: $mismatchNominatim);
$throwData = callTool($throwServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe'])['result']['structuredContent'] ?? [];
check('search(place): タイル取得の例外も無視して次のタイルを続ける',
    ($throwData['center'] ?? null) === ['lat' => 35.0, 'lon' => 136.0]
    && $throwCount === 2);

// 6) Nominatim も Overpass も一致が無ければ検索せず isError を返す
$noneServer = new McpServer($taxonomy, $searchSpy, $db,
    fetchOverpass: static fn (string $query): array => ['elements' => []],
    fetchNominatim: $mismatchNominatim);
$searchSpy->arguments = [];
$none = callTool($noneServer, 'search_facilities', ['place' => '福岡大学', 'category_id' => 'cafe']);
check('search(place): 一致する地名が無ければ検索せず isError と地名を返す（无关な场所で検索しない）',
    ($none['result']['isError'] ?? null) === true
    && ($none['result']['content'][0]['text'] ?? null) === '地名が見つかりません: 福岡大学'
    && $searchSpy->arguments === []);

$searchSpy->facilities = array_fill(0, 55, $first);
foreach ([[], ['limit' => 51]] as $limitArgs) {
    $limited = callTool($filterServer, 'search_facilities', ['bbox' => $bbox] + $limitArgs);
    $limitedData = $limited['result']['structuredContent'] ?? [];
    $label = $limitArgs['limit'] ?? '省略';
    check("search(limit=$label): total=55、returned=50",
        ($limitedData['total'] ?? null) === 55 && ($limitedData['returned'] ?? null) === 50
        && count($limitedData['facilities'] ?? []) === 50);
}

/* 6. add_to_book ---------------------------------------------------------- */
$addArgs = ['type' => 'node', 'id' => 1001, 'memo' => 'コーヒーが美味しい', 'rating' => 4, 'book' => 'まちの本'];
foreach ([null, 'invalid-token', $db->createAuthToken(42, -1)] as $invalidToken) {
    $resp = callTool($server, 'add_to_book', $addArgs, $invalidToken);
    check('add_to_book: トークンなし・無効・期限切れは認証エラー',
        ($resp['result']['isError'] ?? null) === true
        && str_contains((string) ($resp['result']['content'][0]['text'] ?? ''), '認証が必要です'));
}
check('add_to_book: 認証失敗時は Overpass を呼ばない', $queries === []);

$resp = callTool($server, 'add_to_book', $addArgs, $token);
$data = toolText($resp);
check('add_to_book: created と enriched が返る',
    ($resp['result']['isError'] ?? null) === false && ($data['enriched'] ?? null) === true
    && ($data['osmid'] ?? null) === 'node/1001' && isset($data['created']['id']));
$key = substr(sha1('42:まちの本'), 0, 12);
$book = $db->getBook(42, $key);
check('add_to_book: 決定的なキーで新規公開冊子が作られる',
    ($book['name'] ?? null) === 'まちの本' && ($book['is_public'] ?? null) === 1);
$saved = $db->listMemosByBook((int) ($book['id'] ?? 0))[0] ?? [];
check('add_to_book: 名前・座標・全タグ・メモ・評価を保存',
    ($saved['name'] ?? null) === 'カフェA' && ($saved['latitude'] ?? null) === 35.678
    && ($saved['longitude'] ?? null) === 139.755 && ($saved['memo'] ?? null) === $addArgs['memo']
    && ($saved['rating'] ?? null) === 4 && json_decode($saved['tags_json'] ?? 'null', true) === $tags
    && $queries === ['[out:json][timeout:15];node(1001);out body center;']);

$data = toolText(callTool($server, 'add_to_book', ['type' => 'way', 'id' => 2001, 'book' => '別の冊子'], $token));
check('add_to_book: 同名の既存冊子に way の center を保存',
    ($data['enriched'] ?? null) === true && ($data['created']['book_id'] ?? null) === $otherBook['id']
    && ($data['created']['latitude'] ?? null) === 35.68 && ($data['created']['longitude'] ?? null) === 139.757);

$data = toolText(callTool($server, 'add_to_book', ['type' => 'relation', 'id' => 3001, 'book' => 'テスト冊子', 'memo' => '取得失敗時のメモ'], $token));
$saved = array_column($db->listMemosByBook($publicBook['id']), null, 'osmid')['relation/3001'] ?? [];
check('add_to_book: Overpass 失敗時も保存し enriched:false を返す',
    ($data['enriched'] ?? null) === false && ($saved['memo'] ?? null) === '取得失敗時のメモ'
    && array_key_exists('tags_json', $saved) && $saved['tags_json'] === null);

$resp = callTool($server, 'add_to_book', ['type' => 'planet', 'id' => 1], $token);
check('add_to_book: type 不正は isError', ($resp['result']['isError'] ?? null) === true);

/* 7. エラー系 ------------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 13, 'method' => 'unknown_method']);
check('未知のメソッドは -32601', ($resp['error']['code'] ?? null) === -32601);
$resp = $server->handle(['id' => 14, 'method' => 'ping']);
check('jsonrpc が無いリクエストは -32600', ($resp['error']['code'] ?? null) === -32600);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 15, 'method' => 'tools/call', 'params' => ['name' => 'nope']]);
check('未知の道具はツールエラー（isError）', ($resp['result']['isError'] ?? null) === true);

/* 8. list_memos ----------------------------------------------------------- */
$data = toolText(callTool($server, 'list_memos', ['userid' => 'testuser']));
check('list_memos: 公開冊子の有効なメモだけを集計',
    ($data['total'] ?? null) === 5 && count($data['memos'] ?? []) === 5
    && array_column($data['books'] ?? [], 'count', 'book_key') === ['key-1' => 3, 'key-2' => 1, $key => 1]);
check('list_memos: SQLite の評価を従来の文字列で返す', ($data['memos'][0]['rating'] ?? null) === '4');
$data = toolText(callTool($server, 'list_memos', ['userid' => 42, 'book' => '別の冊子']));
check('list_memos: 数値の OSM ID と冊子名で絞り込める',
    ($data['total'] ?? null) === 1 && ($data['memos'][0]['osmid'] ?? null) === 'way/2001');
$data = toolText(callTool($server, 'list_memos', ['userid' => '42', 'book_key' => $key]));
check('list_memos: 文字列の OSM ID と冊子キーで絞り込める',
    ($data['total'] ?? null) === 1 && ($data['memos'][0]['osmid'] ?? null) === 'node/1001');
$data = toolText(callTool($server, 'list_memos', ['userid' => 'testuser', 'book_key' => 'private']));
check('list_memos: 非公開冊子をキーで直接指定しても取得できない', ($data['total'] ?? null) === 0);
$data = toolText(callTool($server, 'list_memos', ['userid' => 'unknown']));
check('list_memos: 存在しない利用者は空の結果',
    ($data['total'] ?? null) === 0 && ($data['books'] ?? null) === [] && ($data['memos'] ?? null) === []);
$resp = callTool($server, 'list_memos', []);
check('list_memos: userid 無しは isError', ($resp['result']['isError'] ?? null) === true);

/* 結果 -------------------------------------------------------------------- */
echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);

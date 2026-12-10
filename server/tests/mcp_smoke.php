<?php
/**
 * MCP サーバーのスモークテスト。
 *
 * HTTP を経由させず、McpServer::handle() を直接呼び出して検証する。
 * ネットワークに依存しない（CmmClient はモックに差し替える）。
 *
 * 実行: php server/tests/mcp_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/CmmClient.php';
require $serverDir . '/lib/McpServer.php';
require __DIR__ . '/SearchService.stub.php';

$taxonomy = json_decode((string) file_get_contents($serverDir . '/data/taxonomy.json'), true) ?: ['categories' => []];

// ネットワークにアクセスしない CmmClient モック（呼び出しを記録する）
$mockCmm = new class extends CmmClient {
    public array $calls = [];

    public function writeBatch(string $token, array $changes): array
    {
        $this->calls[] = ['token' => $token, 'changes' => $changes];
        $osmid = $changes['creates'][0]['osmid'] ?? '';
        return [
            'status' => 'ok',
            'created' => [['id' => '999', 'osmid' => $osmid]],
            'updated' => [],
            'deleted' => [],
        ];
    }
    public function fetchActivities(string $userid, ?string $book = null, ?string $bookKey = null): array
    {
        $items = [
            ['osmid' => 'node/1001', 'name' => 'カフェA', 'book' => 'テスト冊子', 'book_key' => 'key-1',
             'memo' => 'メモ1', 'latitude' => 35.678, 'longitude' => 139.755,
             'tags' => '{"name":"カフェA","amenity":"cafe","rating":"4"}'],
            ['osmid' => 'node/1002', 'name' => '店B', 'book' => 'テスト冊子', 'book_key' => 'key-1',
             'memo' => '', 'latitude' => 35.679, 'longitude' => 139.756, 'tags' => '{}'],
            ['osmid' => 'way/2001', 'name' => '店C', 'book' => '別の冊子', 'book_key' => 'key-2',
             'memo' => '', 'latitude' => 35.68, 'longitude' => 139.757, 'tags' => '{}'],
        ];
        if ($book !== null) {
            $items = array_values(array_filter($items, fn ($i) => $i['book'] === $book));
        }
        return $items;
    }
};

$server = new McpServer($taxonomy, new SearchService(), $mockCmm);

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
check('initialize: capabilities.tools が {}', json_encode($resp['result']['capabilities'] ?? null) === '{"tools":{}}');
check('initialize: serverInfo', ($resp['result']['serverInfo'] ?? null) === ['name' => 'machi-scrapbook', 'version' => McpServer::SERVER_VERSION]);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => []]);
check('initialize: 未指定時はデフォルト protocolVersion', ($resp['result']['protocolVersion'] ?? null) === '2025-03-26');

/* 2. ping / 通知 ---------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 2, 'method' => 'ping']);
check('ping: result が {}', json_encode($resp['result'] ?? null) === '{}');
check('通知（id なし）は応答しない（null）', $server->handle(['jsonrpc' => '2.0', 'method' => 'notifications/initialized']) === null);

/* 3. tools/list ----------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 3, 'method' => 'tools/list']);
$tools = $resp['result']['tools'] ?? [];
check('tools/list: 4 道具', count($tools) === 4);
$names = array_column($tools, 'name');
sort($names);
check('tools/list: 道具名が一致', $names === ['add_to_book', 'list_categories', 'list_memos', 'search_facilities']);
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
$first = $data['facilities'][0] ?? [];
check('search: 施設は name/label/lat/lon/attributes のみ', array_keys($first) === ['name', 'label', 'lat', 'lon', 'attributes']);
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

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 9, 'method' => 'tools/call', 'params' => ['name' => 'search_facilities', 'arguments' => ['keyword' => 'カフェ']]]);
check('search: 範囲指定なしは isError', ($resp['result']['isError'] ?? null) === true);

/* 6. add_to_book ---------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 10, 'method' => 'tools/call', 'params' => [
    'name' => 'add_to_book',
    'arguments' => ['type' => 'node', 'id' => 1001, 'memo' => 'コーヒーが美味しい'],
]]);
check('add_to_book: トークンなしは isError「認証が必要です」',
    ($resp['result']['isError'] ?? null) === true
    && str_contains((string) ($resp['result']['content'][0]['text'] ?? ''), '認証が必要です'));

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 11, 'method' => 'tools/call', 'params' => [
    'name' => 'add_to_book',
    'arguments' => ['type' => 'node', 'id' => 1001, 'memo' => 'コーヒーが美味しい', 'rating' => 4, 'book' => 'まちの本'],
]], 'test-token');
$data = toolText($resp);
check('add_to_book: 成功（isError false）', ($resp['result']['isError'] ?? null) === false);
$call = $mockCmm->calls[0] ?? null;
check('add_to_book: CMM に正しいペイロードが送られた',
    ($call['token'] ?? null) === 'test-token'
    && ($call['changes']['creates'][0] ?? null) === ['osmid' => 'node/1001', 'memo' => 'コーヒーが美味しい', 'book' => 'まちの本', 'rating' => '4']
    && ($call['changes']['updates'] ?? null) === [] && ($call['changes']['deletes'] ?? null) === []);
check('add_to_book: created が返る', ($data['osmid'] ?? null) === 'node/1001' && ($data['created']['id'] ?? null) === '999');

$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 12, 'method' => 'tools/call', 'params' => [
    'name' => 'add_to_book',
    'arguments' => ['type' => 'planet', 'id' => 1],
]], 'test-token');
check('add_to_book: type 不正は isError', ($resp['result']['isError'] ?? null) === true);

/* 7. エラー系 ------------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 13, 'method' => 'unknown_method']);
check('未知のメソッドは -32601', ($resp['error']['code'] ?? null) === -32601);
$resp = $server->handle(['id' => 14, 'method' => 'ping']);
check('jsonrpc が無いリクエストは -32600', ($resp['error']['code'] ?? null) === -32600);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 15, 'method' => 'tools/call', 'params' => ['name' => 'nope']]);
check('未知の道具はツールエラー（isError）', ($resp['result']['isError'] ?? null) === true);

/* 結果 -------------------------------------------------------------------- */
/* 7. list_memos ----------------------------------------------------------- */
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 20, 'method' => 'tools/call', 'params' => ['name' => 'list_memos', 'arguments' => ['userid' => 'testuser']]]);
$data = toolText($resp);
check('list_memos: total 3 件', ($data['total'] ?? null) === 3);
check('list_memos: 冊子集計 2 冊', count($data['books'] ?? []) === 2);
check('list_memos: rating が tags から拾える', ($data['memos'][0]['rating'] ?? null) === '4');
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 21, 'method' => 'tools/call', 'params' => ['name' => 'list_memos', 'arguments' => ['userid' => 'testuser', 'book' => '別の冊子']]]);
$data = toolText($resp);
check('list_memos(book): 1 件に絞れる', ($data['total'] ?? null) === 1);
$resp = $server->handle(['jsonrpc' => '2.0', 'id' => 22, 'method' => 'tools/call', 'params' => ['name' => 'list_memos', 'arguments' => []]]);
check('list_memos: userid 無しは isError', ($resp['result']['isError'] ?? null) === true);

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);

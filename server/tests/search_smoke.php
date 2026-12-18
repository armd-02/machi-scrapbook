<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../lib/SearchService.php';

function checkSearch(bool $condition, string $description): void
{
    if (!$condition) {
        throw new RuntimeException($description);
    }
}

$fixtures = __DIR__ . '/fixtures/search';
$response = json_decode(file_get_contents($fixtures . '/overpass.json'), true, 512, JSON_THROW_ON_ERROR);
$query = '';
$service = new SearchService($fixtures, static function (string $ql) use (&$query, &$response): array {
    $query = $ql;
    return $response;
});
$bbox = ['south' => 34.70, 'west' => 135.49, 'north' => 34.71, 'east' => 135.50];
$params = ['bbox' => $bbox, 'categoryId' => 'cafe'];

$result = $service->search($params);
checkSearch($result['meta'] === ['count' => 3, 'total' => 3, 'timestamp_osm_base' => '2026-01-01T00:00:00Z'], '件数とデータ時刻');
checkSearch(str_ends_with($query, "out body bb center;\n"), '出力オプションの順序');
checkSearch(str_contains($query, 'node["amenity"~"^(cafe|internet_cafe)$"](34.700000,135.490000,34.710000,135.500000);')
    && str_contains($query, 'relation["office"="coworking"]'), 'OR・複数値・BBOX クエリ');
$byId = array_column($result['facilities'], null, 'id');
[$node, $way, $relation] = [$byId[1], $byId[2], $byId[3]];
$distances = array_column($result['facilities'], 'distance_m');
$sorted = $distances;
sort($sorted);
checkSearch($distances === $sorted, '中心からの距離順');
checkSearch($node['lat'] === 34.701 && $node['attributes'] === [
    'wheelchair' => 'limited', 'wifi' => true, 'power' => true,
], 'ノード座標と属性');
checkSearch($way['lon'] === 135.496 && $way['name'] === 'コーヒーショップ'
    && $way['label'] === 'コーヒーショップ', 'way の中心と具体的な種別ラベル');
checkSearch($relation['lat'] === 34.703 && $relation['name'] === '貸しスペース'
    && $relation['attributes']['power'] === false, 'relation の中心・日本語名・電源なし');

$result = $service->search($params + ['keyword' => ' a　b c ']);
checkSearch(array_column($result['facilities'], 'id') === [3, 1], '別名・全角・空白と完全一致優先');
$result = $service->search($params + ['filters' => ['wifi' => true, 'power' => true, 'wheelchair' => true]]);
checkSearch(array_column($result['facilities'], 'id') === [2, 1], '属性フィルタの AND 条件');

$service->search(['bbox' => $bbox, 'detailId' => 'accessible_cafe']);
checkSearch(str_contains($query, 'way["amenity"="cafe"]["toilets:wheelchair"]'), 'detailId の AND・キー存在クエリ');

// 避難場所（evacuation）: amenity=shelter からピクニックシェルター等を除く否定正規表現
// （src/data/categories.js の exclude と同じ意味）。assembly_point ブランチは除外なし。
$service->search(['bbox' => $bbox, 'categoryId' => 'evacuation']);
checkSearch(str_contains($query, 'node["amenity"="shelter"]["shelter_type"!~"^(picnic_shelter|public_transport|gazebo|pavilion|pergola|sun_shelter)$"]'),
    '避難場所の shelter_type 除外否定フィルタ');
checkSearch(str_contains($query, 'node["emergency"="assembly_point"](34.700000,135.490000,34.710000,135.500000);'),
    '避難場所の assembly_point ブランチは除外なし');

foreach ([['bbox' => []] + $params, ['categoryId' => 'unknown'] + $params, $params + ['filters' => ['wifi' => 'yes']]] as $invalid) {
    try {
        $service->search($invalid);
        throw new RuntimeException('不正な入力が受理されました。');
    } catch (InvalidArgumentException) {
        // 不正な入力として処理された。
    }
}

$sample = $response['elements'][0];
$response = ['elements' => []];
for ($id = 1; $id <= 501; $id++) {
    $response['elements'][] = ['id' => $id] + $sample;
}
$response['elements'][] = [
    'id' => 502,
    'tags' => ['amenity' => 'cafe', 'name' => 'ABC'],
] + $sample;
$result = $service->search($params + ['keyword' => 'ABC']);
checkSearch($result['meta'] === ['count' => 500, 'total' => 502, 'timestamp_osm_base' => null]
    && $result['facilities'][0]['id'] === 502, '500 件の上限は完全一致の並べ替え後に適用');

$tagsById = [
    1 => ['tactile_paving' => 'yes'],
    2 => ['tactile_paving' => 'separate'],
    3 => ['barrier' => 'kerb'],
    4 => ['kerb' => 'lowered'],
    5 => ['traffic_signals:sound' => 'yes'],
    6 => ['traffic_signals:vibration' => 'yes'],
    7 => ['highway' => 'elevator'],
    8 => ['ramp:wheelchair' => 'yes'],
    9 => ['wheelchair' => 'yes'],
    10 => ['wheelchair' => 'designated'],
    11 => ['wheelchair' => 'limited'],
    12 => ['toilets:wheelchair' => 'yes'],
    13 => ['tactile_paving' => 'no', 'wheelchair' => 'no', 'toilets:wheelchair' => 'no',
        'traffic_signals:sound' => 'no', 'traffic_signals:vibration' => 'no'],
    14 => [],
];
$response = ['elements' => []];
foreach ($tagsById as $id => $tags) {
    $response['elements'][] = ['type' => 'node', 'id' => $id, 'lat' => 34.705, 'lon' => 135.495,
        'tags' => $tags + ['amenity' => 'cafe', 'name' => 'テストカフェ']];
}
$args = ['bbox' => $bbox, 'category_id' => 'cafe'];
foreach ([
    [['tactile_paving' => true], [1, 2]],
    [['barrier_only' => true], range(1, 12)],
    [['tactile_paving' => true, 'barrier_only' => true], [1, 2]],
    [['barrier_only' => true, 'wheelchair' => true], [9, 10, 11]],
    [['tactile_paving' => false, 'barrier_only' => false], range(1, 14)],
] as [$filters, $expectedIds]) {
    $ids = array_column($service->searchFacilities($args + $filters), 'id');
    sort($ids);
    checkSearch($ids === $expectedIds, 'カフェの絞り込み: ' . json_encode($filters));
}
checkSearch(str_contains($query, 'node["amenity"~"^(cafe|internet_cafe)$"]'), '絞り込み時もカフェの検索条件を使用');

$barrierFree = new SearchService(__DIR__ . '/../data', static function (string $ql) use (&$query): array {
    $query = $ql;
    $center = ['lat' => 34.705, 'lon' => 135.495];
    return ['elements' => [
        ['type' => 'way', 'id' => 1, 'center' => $center,
            'tags' => ['highway' => 'footway', 'tactile_paving' => 'yes']],
        ['type' => 'way', 'id' => 5, 'center' => $center,
            'tags' => ['highway' => 'pedestrian']],
        ['type' => 'node', 'id' => 2, 'tags' => ['highway' => 'crossing', 'tactile_paving' => 'no']] + $center,
        ['type' => 'node', 'id' => 3, 'tags' => ['traffic_signals:sound' => 'yes']] + $center,
        ['type' => 'relation', 'id' => 4, 'center' => $center,
            'tags' => ['amenity' => 'cafe', 'name' => 'テストカフェ', 'wheelchair' => 'limited']],
    ]];
});
$facilities = $barrierFree->searchFacilities(['bbox' => $bbox, 'category_id' => 'barrier_free']);
foreach ([
    'way[highway~"^(footway|path|steps|pedestrian)$"]', 'node[highway=crossing]', 'node[barrier=kerb]', 'node[kerb]',
    'node["traffic_signals:sound"]', 'node["traffic_signals:vibration"]', 'nw[highway=elevator]',
    'nw[amenity=toilets]', 'nw[parking_space=disabled]', 'nw["ramp:wheelchair"]',
    'nwr[wheelchair~"^(yes|limited|no|designated)$"]', 'nwr["toilets:wheelchair"]',
] as $clause) {
    checkSearch(str_contains($query, $clause . '(34.700000,135.490000,34.710000,135.500000);'),
        "バリアフリー専用クエリ: $clause");
}
checkSearch(str_ends_with($query, "\n);\nout body bb center;\n")
    && !str_contains($query, 'node["amenity"]'), '汎用施設クエリを含めず中心点を取得');
$byId = array_column($facilities, null, 'id');
checkSearch($byId[1]['label'] === '歩道（点字ブロックあり）'
    && $byId[2]['label'] === '横断歩道（点字ブロックなし）'
    && $byId[3]['label'] === '音声案内信号（点字ブロック未記録）'
    && $byId[4]['name'] === 'テストカフェ'
    && str_ends_with($byId[4]['label'], '（点字ブロック未記録）')
    && $byId[5]['label'] === '歩行者専用道路（点字ブロック未記録）',
    'バリアフリーの種別、点字ブロックの状態、既存の施設名');

echo "search smoke passed\n";

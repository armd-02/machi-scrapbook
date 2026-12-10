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
checkSearch($result['meta'] === ['count' => 3, 'timestamp_osm_base' => '2026-01-01T00:00:00Z'], '件数とデータ時刻');
checkSearch(str_ends_with($query, "out body bb center;\n"), '出力オプションの順序');
checkSearch(str_contains($query, 'node["amenity"~"^(cafe|internet_cafe)$"](34.700000,135.490000,34.710000,135.500000);')
    && str_contains($query, 'relation["office"="coworking"]'), 'OR・複数値・BBOX クエリ');
[$node, $way, $relation] = $result['facilities'];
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
checkSearch(array_column($result['facilities'], 'id') === [1, 2], '属性フィルタの AND 条件');

$service->search(['bbox' => $bbox, 'detailId' => 'accessible_cafe']);
checkSearch(str_contains($query, 'way["amenity"="cafe"]["toilets:wheelchair"]'), 'detailId の AND・キー存在クエリ');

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
checkSearch($result['meta'] === ['count' => 500, 'timestamp_osm_base' => null]
    && $result['facilities'][0]['id'] === 502, '500 件の上限は完全一致の並べ替え後に適用');

echo "search smoke passed\n";

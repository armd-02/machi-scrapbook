<?php
/**
 * SearchService スタブ（モック）。
 *
 * 別担当が実装する server/lib/SearchService.php と同じ契約を持つスタブ:
 *
 *     searchFacilities(array $params): array
 *
 * - $params: bbox / lat / lon / radius_m / category_id / keyword / wifi / power / wheelchair
 * - 戻り値: 施設配列。各要素は
 *     ['type' => 'node|way|relation', 'id' => int, 'name' => string,
 *      'label' => string, 'lat' => float, 'lon' => float, 'tags' => array]
 *
 * 実物の SearchService.php が server/lib/ に置かれると、mcp.php はスタブではなく
 * 実物を自動的に読み込む（このファイルを削除・無視して差し替える）。
 *
 * スタブの動作:
 * - bbox / 近傍（haversine）/ keyword / wifi / power / wheelchair の絞り込みは実装
 * - category_id は無視（実物は種別を OSM タグ条件に解決して検索する）
 */

class SearchService
{
    public function searchFacilities(array $params): array
    {
        $results = self::mockFacilities();

        // bbox（境界値を含む）
        $bbox = $params['bbox'] ?? null;
        if (is_array($bbox) && array_reduce(['south', 'west', 'north', 'east'], fn ($ok, $k) => $ok && is_numeric($bbox[$k] ?? null), true)) {
            $results = array_filter($results, fn ($f) =>
                $f['lat'] >= (float) $bbox['south'] && $f['lat'] <= (float) $bbox['north']
                && $f['lon'] >= (float) $bbox['west'] && $f['lon'] <= (float) $bbox['east']);
        }

        // 近傍（中心 + 半径 m）
        if (is_numeric($params['lat'] ?? null) && is_numeric($params['lon'] ?? null) && is_numeric($params['radius_m'] ?? null)) {
            $radius = (float) $params['radius_m'];
            $lat0 = (float) $params['lat'];
            $lon0 = (float) $params['lon'];
            $results = array_filter($results, fn ($f) => self::distanceM($f['lat'], $f['lon'], $lat0, $lon0) <= $radius);
        }

        // keyword（施設名の部分一致・大小文字無視）
        $keyword = $params['keyword'] ?? null;
        if (is_string($keyword) && $keyword !== '') {
            $kw = strtolower($keyword);
            $results = array_filter($results, fn ($f) => str_contains(strtolower((string) ($f['name'] ?? '')), $kw));
        }

        // wifi（bool: あり / 無し。front の wifiStatus 判定と同一）
        if (isset($params['wifi']) && is_bool($params['wifi'])) {
            $want = $params['wifi'] ? 'yes' : 'no';
            $results = array_filter($results, fn ($f) => self::wifiStatus($f['tags'] ?? []) === $want);
        }

        // power（bool: あり / 無し。front の powerStatus 判定と同一）
        if (isset($params['power']) && is_bool($params['power'])) {
            $want = $params['power'] ? 'yes' : 'no';
            $results = array_filter($results, fn ($f) => self::powerStatus($f['tags'] ?? []) === $want);
        }

        // wheelchair（bool: 対応可=yes のみ / それ以外）
        if (isset($params['wheelchair']) && is_bool($params['wheelchair'])) {
            $flag = $params['wheelchair'];
            $results = array_filter($results, fn ($f) => ((($f['tags'] ?? [])['wheelchair'] ?? null) === 'yes') === $flag);
        }

        // category_id: スタブは無視（実物が種別→タグ条件を解決する）
        return array_values($results);
    }

    /** Wi-Fi の状況（internet_access タグ）。src/utils/powerWifi.js の wifiStatus と同一 */
    private static function wifiStatus(array $tags): string
    {
        $v = $tags['internet_access'] ?? null;
        if (!is_string($v) || $v === '') {
            return 'unknown';
        }
        return $v === 'no' ? 'no' : 'yes';
    }

    /** 電源の状況（power_supply ＋ socket 系キー）。src/utils/powerWifi.js の powerStatus と同一 */
    private static function powerStatus(array $tags): string
    {
        if (($tags['power_supply'] ?? null) === 'yes') {
            return 'yes';
        }
        foreach ($tags as $key => $value) {
            if ($key !== 'socket' && !str_starts_with((string) $key, 'socket:')) {
                continue;
            }
            if (is_string($value) && $value !== '' && $value !== 'no') {
                return 'yes';
            }
        }
        if (($tags['power_supply'] ?? null) === 'no' || ($tags['socket'] ?? null) === 'no') {
            return 'no';
        }
        return 'unknown';
    }

    /** haversine 距離（m） */
    private static function distanceM(float $lat1, float $lon1, float $lat2, float $lon2): float
    {
        $r = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLon = deg2rad($lon2 - $lon1);
        $a = sin($dLat / 2) ** 2 + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLon / 2) ** 2;
        return 2 * $r * asin(min(1.0, sqrt($a)));
    }

    /** モック施設データ（東京・神保町あたり） */
    private static function mockFacilities(): array
    {
        return [
            ['type' => 'node', 'id' => 1001, 'name' => 'カフェ まち', 'label' => 'カフェ',
             'lat' => 35.6784, 'lon' => 139.7553,
             'tags' => ['amenity' => 'cafe', 'internet_access' => 'wifi', 'wheelchair' => 'yes',
                        'opening_hours' => 'Mo-Sa 09:00-18:00', 'phone' => '03-1234-5678']],
            ['type' => 'node', 'id' => 1002, 'name' => 'ラーメン きじ', 'label' => 'レストラン',
             'lat' => 35.6780, 'lon' => 139.7560,
             'tags' => ['amenity' => 'restaurant', 'cuisine' => 'ramen', 'opening_hours' => '11:00-21:00']],
            ['type' => 'way', 'id' => 2001, 'name' => 'まち薬局', 'label' => '薬局・ドラッグストア',
             'lat' => 35.6790, 'lon' => 139.7540,
             'tags' => ['amenity' => 'pharmacy', 'wheelchair' => 'limited']],
            ['type' => 'node', 'id' => 1003, 'name' => 'まち図書館', 'label' => '図書館',
             'lat' => 35.6795, 'lon' => 139.7570,
             'tags' => ['amenity' => 'library', 'internet_access' => 'wifi', 'power_supply' => 'yes', 'wheelchair' => 'yes']],
            ['type' => 'way', 'id' => 2002, 'name' => 'コンビニ まち', 'label' => 'コンビニ・スーパー',
             'lat' => 35.6770, 'lon' => 139.7545,
             'tags' => ['shop' => 'convenience', 'power_supply' => 'no']],
            ['type' => 'node', 'id' => 1004, 'name' => '居酒屋 こまち', 'label' => 'バー・居酒屋',
             'lat' => 35.6765, 'lon' => 139.7565,
             'tags' => ['amenity' => 'izakaya', 'internet_access' => 'no', 'wheelchair' => 'no']],
        ];
    }
}

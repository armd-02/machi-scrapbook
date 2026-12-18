<?php
declare(strict_types=1);

function searchFacilities(array $params): array
{
    return (new SearchService())->search($params);
}

final class SearchService
{
    private const ENDPOINT = 'https://armd-01.sakura.ne.jp/api/interpreter';
    private const LIMIT = 500;
    private const TAG_PRIORITY = [
        'amenity', 'shop', 'tourism', 'leisure', 'healthcare', 'office',
        'craft', 'sport', 'railway', 'aeroway', 'emergency', 'highway',
    ];
    private const CATEGORY_ORDER = [
        'cafe', 'restaurant', 'fast_food', 'bar_izakaya', 'convenience',
        'retail', 'pharmacy', 'hospital', 'school', 'bank', 'toilets', 'telephone',
        'public_facility', 'park', 'sports', 'museum', 'worship',
        'accommodation', 'transport',
        // (parking-split) 駐車場2種別。一般を月極・専用より先に照合する
        // （ユーザー決定 2026-12-17。amenity=parking を access/fee/name で振り分け）
        'parking_general', 'parking_monthly',
        'food_drink', 'entrance_gate',
        'funeral', 'bath', 'hair_beauty', 'cleaning', 'car_repair', 'tattoo', 'storage_rental',
        'venue', 'entertainment', 'evacuation', 'aed', 'water_supply', 'emergency_phone',
        'fire_hydrant', 'fire_extinguisher', 'disaster_response', 'craft',
    ];

    private Closure $fetch;

    public function __construct(
        private string $dataDir = __DIR__ . '/../data',
        ?Closure $fetch = null
    ) {
        $this->fetch = $fetch ?? Closure::fromCallable([self::class, 'fetchOverpass']);
    }

    /**
     * MCP 道具の引数（bbox または lat/lon/radius_m、category_id、keyword、
     * wifi/power/wheelchair/tactile_paving/barrier_only の真偽値）を受けて施設配列だけを返す。
     * 統合時に Muse が追加したアダプタ。
     */
    public function searchFacilities(array $args): array
    {
        $bbox = $args['bbox'] ?? null;
        if (!is_array($bbox)
            && is_numeric($args['lat'] ?? null) && is_numeric($args['lon'] ?? null)
            && is_numeric($args['radius_m'] ?? null) && (float) $args['radius_m'] > 0) {
            $lat = (float) $args['lat'];
            $lon = (float) $args['lon'];
            $radius = (float) $args['radius_m'];
            $dLat = $radius / 111320.0;
            $dLon = $radius / (111320.0 * max(0.01, cos(deg2rad($lat))));
            $bbox = [
                'south' => $lat - $dLat, 'west' => $lon - $dLon,
                'north' => $lat + $dLat, 'east' => $lon + $dLon,
            ];
        }
        $categoryId = $args['category_id'] ?? $args['categoryId'] ?? $args['detailId'] ?? null;
        if (!is_string($categoryId) || $categoryId === '') {
            throw new InvalidArgumentException(
                'category_id を指定してください。種別の一覧は list_categories で取得できます。');
        }
        $filters = [];
        foreach (['wifi', 'power', 'wheelchair', 'tactile_paving', 'barrier_only'] as $key) {
            if (($args[$key] ?? null) === true) {
                $filters[$key] = true;
            }
        }
        $center = null;
        if (is_numeric($args['lat'] ?? null) && is_numeric($args['lon'] ?? null)) {
            $center = ['lat' => (float) $args['lat'], 'lon' => (float) $args['lon']];
        }
        $keyword = is_string($args['keyword'] ?? null) ? $args['keyword'] : '';
        if (str_contains($keyword, '点字ブロック') && !preg_match('/(なし|無い|ない|未記録)/u', $keyword)) {
            $filters['tactile_paving'] = true;
            $keyword = trim(str_replace('点字ブロック', '', $keyword));
        }
        $result = $this->search([
            'bbox' => $bbox,
            'center' => $center,
            'categoryId' => $categoryId,
            'keyword' => $keyword,
            'filters' => $filters,
        ]);
        return $result['facilities'] ?? [];
    }

    public function search(array $params): array
    {
        $bbox = self::bbox($params['bbox'] ?? null);
        $categoryId = $params['detailId'] ?? $params['categoryId'] ?? null;
        $keyword = $params['keyword'] ?? '';
        $filters = $params['filters'] ?? [];
        if (!is_string($categoryId) || $categoryId === '') {
            throw new InvalidArgumentException('categoryId または detailId を指定してください。');
        }
        if (!is_string($keyword) || !is_array($filters)) {
            throw new InvalidArgumentException('keyword または filters の形式が不正です。');
        }
        foreach (['wifi', 'power', 'wheelchair', 'tactile_paving', 'barrier_only'] as $key) {
            if (array_key_exists($key, $filters) && !is_bool($filters[$key])) {
                throw new InvalidArgumentException("filters.$key は真偽値で指定してください。");
            }
        }

        $center = $params['center'] ?? null;
        if (!is_array($center) || !is_numeric($center['lat'] ?? null) || !is_numeric($center['lon'] ?? null)) {
            $b = is_array($params['bbox'] ?? null) ? $params['bbox'] : [];
            $center = (isset($b['south'], $b['north'], $b['west'], $b['east']))
                ? ['lat' => ((float) $b['south'] + (float) $b['north']) / 2,
                   'lon' => ((float) $b['west'] + (float) $b['east']) / 2]
                : null;
        }
        $taxonomy = $this->readData('taxonomy.json');
        $categories = array_column($taxonomy['categories'], null, 'id');
        if (!isset($categories[$categoryId])) {
            throw new InvalidArgumentException('指定されたカテゴリが見つかりません。');
        }
        $labels = $this->readData('labels.json');
        $isBarrierFree = $categoryId === 'barrier_free';
        $query = $isBarrierFree
            ? self::buildBarrierFreeQuery($bbox)
            : self::buildQuery($bbox, $categories[$categoryId]);
        $response = ($this->fetch)($query);
        if (!isset($response['elements']) || !is_array($response['elements'])
            || !empty($response['remark'])) {
            throw new RuntimeException('Overpass から完全な検索結果を取得できませんでした。');
        }

        $keyword = trim($keyword);
        $normalizedKeyword = self::normalize($keyword);
        $exact = [];
        $partial = [];
        foreach ($response['elements'] as $element) {
            $type = $element['type'] ?? null;
            if (!in_array($type, ['node', 'way', 'relation'], true) || !is_int($element['id'] ?? null)) {
                continue;
            }
            $position = $type === 'node' ? $element : ($element['center'] ?? []);
            if (!is_numeric($position['lat'] ?? null) || !is_numeric($position['lon'] ?? null)) {
                continue;
            }
            $tags = (array) ($element['tags'] ?? []);
            if (($type === 'node' && !$tags) || (!$isBarrierFree && self::isSmallUnnamedGarden($element, $tags))) {
                continue;
            }
            $attributes = self::attributes($tags);
            $hasTactilePaving = in_array($tags['tactile_paving'] ?? null, ['yes', 'separate'], true);
            $hasWheelchairAccess = in_array($attributes['wheelchair'], ['yes', 'designated', 'limited'], true);
            if ((($filters['wifi'] ?? false) && !$attributes['wifi'])
                || (($filters['power'] ?? false) && !$attributes['power'])
                || (($filters['wheelchair'] ?? false) && !$hasWheelchairAccess)
                || (($filters['tactile_paving'] ?? false) && !$hasTactilePaving)
                || (($filters['barrier_only'] ?? false) && !(
                    $hasTactilePaving
                    || ($tags['barrier'] ?? null) === 'kerb'
                    || isset($tags['kerb'])
                    || ($tags['traffic_signals:sound'] ?? null) === 'yes'
                    || ($tags['traffic_signals:vibration'] ?? null) === 'yes'
                    || ($tags['highway'] ?? null) === 'elevator'
                    || isset($tags['ramp:wheelchair'])
                    || $hasWheelchairAccess
                    || ($tags['toilets:wheelchair'] ?? null) === 'yes'
                ))) {
                continue;
            }
            $match = $keyword === '' ? 1 : self::nameMatch($tags, $normalizedKeyword);
            if ($match === 0) {
                continue;
            }
            $derivedLabel = self::derivedLabel($tags, $labels, $categories);
            if ($isBarrierFree) {
                $derivedLabel = self::barrierFreeLabel($type, $tags, $derivedLabel ?? self::rawLabel($tags));
            }
            $name = $tags['name'] ?? '';
            if ($name === '' || $name === '名称なし') {
                $name = ($tags['name:ja'] ?? '') ?: $derivedLabel;
            }
            $facility = [
                'type' => $type,
                'id' => $element['id'],
                'name' => $name,
                'label' => $derivedLabel ?? self::rawLabel($tags),
                'lat' => (float) $position['lat'],
                'lon' => (float) $position['lon'],
                'tags' => (object) $tags,
                'attributes' => $attributes,
            ];
            if ($center !== null) {
                $facility['distance_m'] = (int) round(self::distanceM(
                    (float) $center['lat'], (float) $center['lon'],
                    $facility['lat'], $facility['lon']));
                $facility['direction'] = self::directionLabel(
                    (float) $center['lat'], (float) $center['lon'],
                    $facility['lat'], $facility['lon']);
            }
            if ($match === 2) {
                $exact[] = $facility;
            } else {
                $partial[] = $facility;
            }
        }

        $byDistance = static fn (array $a, array $b): int =>
            ($a['distance_m'] ?? PHP_INT_MAX) <=> ($b['distance_m'] ?? PHP_INT_MAX);
        usort($exact, $byDistance);
        usort($partial, $byDistance);
        $total = count($exact) + count($partial);
        $facilities = array_slice(array_merge($exact, $partial), 0, self::LIMIT);
        return [
            'facilities' => $facilities,
            'meta' => [
                'count' => count($facilities),
                'total' => $total,
                'timestamp_osm_base' => $response['osm3s']['timestamp_osm_base'] ?? null,
            ],
        ];
    }

    private static function directionLabel(float $lat1, float $lon1, float $lat2, float $lon2): string
    {
        $y = sin(deg2rad($lon2 - $lon1)) * cos(deg2rad($lat2));
        $x = cos(deg2rad($lat1)) * sin(deg2rad($lat2))
            - sin(deg2rad($lat1)) * cos(deg2rad($lat2)) * cos(deg2rad($lon2 - $lon1));
        $deg = fmod(rad2deg(atan2($y, $x)) + 360.0, 360.0);
        $labels = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
        return $labels[(int) floor(($deg + 22.5) / 45.0) % 8];
    }

    private static function distanceM(float $lat1, float $lon1, float $lat2, float $lon2): float
    {
        $dLat = deg2rad($lat2 - $lat1);
        $dLon = deg2rad($lon2 - $lon1);
        $a = sin($dLat / 2) ** 2
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLon / 2) ** 2;
        return 6371000.0 * 2 * asin(min(1.0, sqrt($a)));
    }

    private static function bbox(mixed $bbox): string
    {
        $values = [];
        foreach (['south' => 90, 'west' => 180, 'north' => 90, 'east' => 180] as $key => $limit) {
            $value = is_array($bbox) ? ($bbox[$key] ?? null) : null;
            if ((!is_float($value) && !is_int($value)) || !is_finite((float) $value) || abs($value) > $limit) {
                throw new InvalidArgumentException("bbox.$key の座標が不正です。");
            }
            $values[$key] = $value;
        }
        if ($values['south'] >= $values['north']
            || (float) $values['west'] === (float) $values['east']) {
            throw new InvalidArgumentException('bbox の範囲が不正です。');
        }
        return implode(',', array_map(static fn ($value) => sprintf('%.6F', $value), $values));
    }

    private function readData(string $filename): array
    {
        $json = @file_get_contents($this->dataDir . '/' . $filename);
        if ($json === false) {
            throw new RuntimeException("検索用の $filename を読み込めませんでした。");
        }
        return json_decode($json, true, 512, JSON_THROW_ON_ERROR);
    }

    private static function buildQuery(string $bbox, array $category): string
    {
        $conditions = [];
        foreach ($category['tags'] as $tag) {
            $filter = self::quote($tag['key']);
            $values = $tag['values'];
            if (count($values) === 1) {
                $filter .= '=' . self::quote($values[0]);
            } elseif (count($values) > 1) {
                $alternatives = array_map(static fn ($value) => addcslashes($value, '\\.^$|()[]*+?{}'), $values);
                $filter .= '~' . self::quote('^(' . implode('|', $alternatives) . ')$');
            }
            // AND追加条件（and）: 同じ角括弧内に正条件を連結する。
            // src/data/categories.js の categoryToQueryFilter の and と同じ意味
            // （parking-split: amenity=parking かつ access=yes 等。
            // values の空配列は「キーの存在」）。
            foreach ($tag['and'] ?? [] as $additional) {
                $filter .= '][' . self::valueFilter($additional);
            }
            // 除外条件（exclude）: 同じ角括弧内に否定正規表現を連結する。
            // src/data/categories.js の categoryToQueryFilter と同じ意味
            // （避難場所の amenity=shelter からピクニックシェルター等を除く）。
            // { key, values } の配列も可（parking-split: 月極・専用は fee と
            // access を両方除外する）。
            foreach (self::normalizeExcludes($tag['exclude'] ?? null) as $exclude) {
                if (!empty($exclude['values'])) {
                    $excludeKey = self::quote((string) $exclude['key']);
                    $excludeAlts = array_map(
                        static fn ($value) => addcslashes($value, '\\.^$|()[]*+?{}'),
                        $exclude['values']
                    );
                    $filter .= '][' . $excludeKey . '!~' . self::quote('^(' . implode('|', $excludeAlts) . ')$');
                }
            }
            // 要求条件（require）: 同じ角括弧内に「キーの存在」を連結する。
            // src/data/categories.js の categoryToQueryFilter の require と同じ意味
            // （entrance-gate-category: 入口・門は name 必須）。
            // absent: true のときは反転して「キーが存在しないこと」[!key]
            // （parking-split: 駐車場（月極・専用）は name 無し）。
            if (isset($tag['require']) && is_array($tag['require'])
                && !empty($tag['require']['key'])) {
                $filter .= !empty($tag['require']['absent'])
                    ? '][!' . self::quote((string) $tag['require']['key'])
                    : '][' . self::quote((string) $tag['require']['key']);
            }
            $conditions[] = '[' . $filter . ']';
        }

        $types = ['node', 'way', 'relation'];
        if (!$conditions) {
            $types = ['node', 'way'];
            foreach (['amenity', 'shop', 'tourism', 'leisure', 'office', 'healthcare', 'craft'] as $key) {
                $conditions[] = '[' . self::quote($key) . ']';
            }
        } elseif ($category['logic'] === 'and') {
            $conditions = [implode('', $conditions)];
        }

        $body = [];
        foreach ($conditions as $filter) {
            foreach ($types as $type) {
                $body[] = "  $type$filter($bbox);";
            }
        }
        return "[out:json][timeout:25];(\n" . implode("\n", $body) . "\n);\nout body bb center;\n";
    }

    private static function buildBarrierFreeQuery(string $bbox): string
    {
        // src/utils/barrierFree.js の buildBarrierFreeQuery と同じ検索対象。
        return <<<QL
        [out:json][timeout:25];
        (
          way[highway~"^(footway|path|steps|pedestrian)$"]($bbox);
          node[highway=crossing]($bbox);
          node[barrier=kerb]($bbox);
          node[kerb]($bbox);
          node["traffic_signals:sound"]($bbox);
          node["traffic_signals:vibration"]($bbox);
          nw[highway=elevator]($bbox);
          nw[amenity=toilets]($bbox);
          nw[parking_space=disabled]($bbox);
          nw["ramp:wheelchair"]($bbox);
          nwr[wheelchair~"^(yes|limited|no|designated)$"]($bbox);
          nwr["toilets:wheelchair"]($bbox);
        );
        out body bb center;

        QL;
    }

    private static function barrierFreeLabel(string $type, array $tags, string $fallback): string
    {
        $highway = $tags['highway'] ?? null;
        $sound = $type === 'node' && ($tags['traffic_signals:sound'] ?? null) === 'yes';
        $vibration = $type === 'node' && ($tags['traffic_signals:vibration'] ?? null) === 'yes';
        $base = match (true) {
            $type === 'node' && $highway === 'crossing' => '横断歩道',
            $sound && $vibration => '音・振動案内信号',
            $sound => '音声案内信号',
            $vibration => '振動案内信号',
            $type === 'node' && (($tags['barrier'] ?? null) === 'kerb' || isset($tags['kerb'])) => '縁石',
            $highway === 'elevator' => 'エレベーター',
            $highway === 'steps' => '階段',
            ($tags['amenity'] ?? null) === 'toilets' => 'トイレ',
            ($tags['parking_space'] ?? null) === 'disabled' => '車椅子用駐車場',
            ($tags['ramp:wheelchair'] ?? null) === 'yes' => 'スロープ',
            $type === 'way' && $highway === 'footway' => '歩道',
            $type === 'way' && $highway === 'path' => '歩行者用通路',
            // iD プリセット名は「歩行者天国」だが、バリアフリー表示では
            // 「歩行者専用道路」とする（src/utils/barrierFree.js の
            // barrierFreeLabel / barrierFreeResults.js と統一）
            $type === 'way' && $highway === 'pedestrian' => '歩行者専用道路',
            default => $fallback,
        };
        $tactile = match ($tags['tactile_paving'] ?? null) {
            'yes' => 'あり',
            'no' => 'なし',
            default => '未記録',
        };
        return $base . '（点字ブロック' . $tactile . '）';
    }

    private static function quote(string $text): string
    {
        return '"' . addcslashes($text, "\\\"\n\r\t") . '"';
    }

    private static function fetchOverpass(string $query): array
    {
        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/x-www-form-urlencoded\r\nConnection: close\r\n",
            'content' => http_build_query(['data' => $query]),
            'timeout' => 25,
            'follow_location' => 0,
        ]]);
        $body = @file_get_contents(self::ENDPOINT, false, $context);
        if ($body === false) {
            throw new RuntimeException('Overpass に接続できないか、応答がタイムアウトしました。');
        }
        return json_decode($body, true, 512, JSON_THROW_ON_ERROR);
    }

    private static function attributes(array $tags): array
    {
        $internet = $tags['internet_access'] ?? '';
        $power = ($tags['power_supply'] ?? null) === 'yes';
        foreach ($tags as $key => $value) {
            if (($key === 'socket' || str_starts_with((string) $key, 'socket:'))
                && is_string($value) && $value !== '' && $value !== 'no') {
                $power = true;
                break;
            }
        }
        return [
            'wheelchair' => $tags['wheelchair'] ?? null,
            'wifi' => is_string($internet) && $internet !== '' && $internet !== 'no',
            'power' => $power,
        ];
    }

    private static function isSmallUnnamedGarden(array $element, array $tags): bool
    {
        if (($tags['leisure'] ?? null) !== 'garden' || ($tags['name'] ?? '') !== '') {
            return false;
        }
        $bounds = $element['bounds'] ?? null;
        if ($element['type'] === 'node' || $bounds === null) {
            return true;
        }
        $meanLat = ($bounds['minlat'] + $bounds['maxlat']) / 2;
        $height = ($bounds['maxlat'] - $bounds['minlat']) * 111320;
        $width = ($bounds['maxlon'] - $bounds['minlon']) * 111320 * cos(deg2rad($meanLat));
        return $height * $width < 1000;
    }

    private static function normalize(string $value): string
    {
        static $fullWidthMap;
        if (class_exists(Normalizer::class)) {
            $value = Normalizer::normalize($value, Normalizer::FORM_KC) ?: $value;
        }
        $fullWidthMap ??= array_combine(
            preg_split('//u', '０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ', -1, PREG_SPLIT_NO_EMPTY),
            str_split('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz')
        );
        $value = strtr($value, $fullWidthMap);
        return strtolower(preg_replace('~[\s\p{Z}・·‧\x{FEFF}]~u', '', str_replace(
            str_split('-_.~^/\\|@#$%&*+<>[]{}()'), '', $value
        )) ?? $value);
    }

    private static function nameMatch(array $tags, string $keyword): int
    {
        $match = 0;
        foreach (['name', 'name:ja', 'official_name', 'alt_name', 'name:en'] as $key) {
            if (!isset($tags[$key]) || $tags[$key] === '') {
                continue;
            }
            $name = self::normalize($tags[$key]);
            if ($name === $keyword) {
                return 2;
            }
            if (str_contains($name, $keyword)) {
                $match = 1;
            }
        }
        return $match;
    }

    private static function derivedLabel(array $tags, array $labels, array $categories): ?string
    {
        $bestLabel = null;
        $bestScore = null;
        foreach ($labels as $entry) {
            $required = $entry['tags'];
            if (!$required || array_intersect_assoc($required, $tags) !== $required) {
                continue;
            }
            $rank = count(self::TAG_PRIORITY);
            foreach (array_keys($required) as $key) {
                $index = array_search(explode(':', $key, 2)[0], self::TAG_PRIORITY, true);
                if ($index !== false) {
                    $rank = min($rank, $index);
                }
            }
            $score = [-count($required), $rank, json_encode($required, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
            if ($bestScore === null || $score < $bestScore) {
                $bestScore = $score;
                $bestLabel = $entry['label'];
            }
        }
        if ($bestLabel !== null) {
            return $bestLabel;
        }
        foreach (self::CATEGORY_ORDER as $id) {
            if (!isset($categories[$id])) {
                continue;
            }
            $category = $categories[$id];
            // 規則セマンティクスは categoryIdForTags / categoryMatch.js と共有
            // （and・require.absent・配列 exclude にも対応。parking-split）。
            $matches = array_filter($category['tags'], static fn (array $rule): bool => self::ruleMatches($rule, $tags));
            if ($matches && ($category['logic'] !== 'and' || count($matches) === count($category['tags']))) {
                return $category['label'];
            }
        }
        return null;
    }

    /**
     * タグ規則（{ key, values, and?, exclude?, require? }）がタグ集合に
     * 一致するかを判定する（buildQuery / categoryMatch.js と同じ意味）。
     *
     * derivedLabel と categoryIdForTags で共有する。
     *
     * @param array $rule taxonomy の1タグ条件
     * @param array $tags 施設のタグ（連想配列）
     */
    private static function ruleMatches(array $rule, array $tags): bool
    {
        // 正条件（key=values のいずれか。values 空配列はキーの存在）
        if (!self::valueMatches($tags, (string) $rule['key'], $rule['values'] ?? [])) {
            return false;
        }
        // AND追加条件（and）: amenity=parking かつ access=yes 等
        // （parking-split。values 空配列は「キーの存在」）
        foreach ($rule['and'] ?? [] as $additional) {
            if (!self::valueMatches($tags, (string) $additional['key'], $additional['values'] ?? [])) {
                return false;
            }
        }
        // 要求条件（require）: 「キーの存在」を要求する
        // （entrance-gate-category: 名前のない門を入口・門としない）。
        // absent: true のときは逆転して「キーが存在しないこと」
        // （parking-split: 月極・専用の駐車場は name 無し）
        if (!empty($rule['require']['key'])) {
            $present = isset($tags[(string) $rule['require']['key']]);
            if (!empty($rule['require']['absent'])) {
                if ($present) {
                    return false;
                }
            } elseif (!$present) {
                return false;
            }
        }
        // 除外条件（exclude）: 除外キーが付いていて除外値なら不整合
        // （キー未設定の要素は残す。categoryMatch.js と同じ意味）。
        // { key, values } の配列も可（parking-split: fee と access を両方除外）
        foreach (self::normalizeExcludes($rule['exclude'] ?? null) as $exclude) {
            if (!empty($exclude['values'])) {
                $excludeKey = (string) $exclude['key'];
                if (isset($tags[$excludeKey])
                    && in_array($tags[$excludeKey], $exclude['values'], true)) {
                    return false;
                }
            }
        }
        return true;
    }

    /**
     * 正条件（{ key, values }）がタグ集合に一致するか。
     * values の空配列は「キーの存在」を意味する。
     */
    private static function valueMatches(array $tags, string $key, array $values): bool
    {
        if ($values === []) {
            return isset($tags[$key]);
        }
        return in_array($tags[$key] ?? null, $values, true);
    }

    /**
     * 単一値フィルタ（key=v / key~"^(v1|v2)$" / key の存在）を
     * 角括弧なしの文字列にする（buildQuery の and 条件用）。
     */
    private static function valueFilter(array $condition): string
    {
        $filter = self::quote((string) $condition['key']);
        $values = $condition['values'] ?? [];
        if (count($values) === 1) {
            $filter .= '=' . self::quote($values[0]);
        } elseif (count($values) > 1) {
            $alternatives = array_map(
                static fn ($value) => addcslashes($value, '\\.^$|()[]*+?{}'),
                $values
            );
            $filter .= '~' . self::quote('^(' . implode('|', $alternatives) . ')$');
        }
        return $filter;
    }

    /**
     * exclude を { key, values } の配列に正規化する
     * （単一オブジェクトと配列の両形式に対応。parking-split）。
     */
    private static function normalizeExcludes(mixed $exclude): array
    {
        if (!is_array($exclude)) {
            return [];
        }
        if (isset($exclude['key']) || isset($exclude['values'])) {
            return [$exclude];
        }
        return array_values($exclude);
    }

    /**
     * タグ集合が一致するカテゴリ ID を taxonomy 内で判定する。
     *
     * derivedLabel と同じ規則セマンティクスを共有する
     * （ruleMatches: and・require.absent・配列 exclude にも対応。
     * src/utils/categoryMatch.js とも同じ意味）。
     * システム管理画面の統計（server/api/admin.php）がメモのタグを
     * 施設種別別に数えるために使う。判定不能なら null。
     *
     * @param array $tags メモのタグ（連想配列）
     * @param array $taxonomy taxonomy.json の中身（['categories' => [...]]）
     */
    public static function categoryIdForTags(array $tags, array $taxonomy): ?string
    {
        $categories = array_column($taxonomy['categories'] ?? [], null, 'id');
        foreach (self::CATEGORY_ORDER as $id) {
            if (!isset($categories[$id])) {
                continue;
            }
            $category = $categories[$id];
            $matches = array_filter($category['tags'], static fn (array $rule): bool => self::ruleMatches($rule, $tags));
            if ($matches && ($category['logic'] !== 'and' || count($matches) === count($category['tags']))) {
                return $id;
            }
        }
        return null;
    }

    private static function rawLabel(array $tags): string
    {
        foreach (array_slice(self::TAG_PRIORITY, 0, -1) as $key) {
            if (isset($tags[$key]) && $tags[$key] !== '') {
                return $tags[$key];
            }
        }
        return '施設';
    }
}

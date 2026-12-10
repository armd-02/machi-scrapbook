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
        'craft', 'sport', 'railway', 'aeroway', 'highway',
    ];
    private const CATEGORY_ORDER = [
        'cafe', 'restaurant', 'fast_food', 'bar_izakaya', 'convenience',
        'retail', 'pharmacy', 'hospital', 'school', 'bank', 'toilets', 'telephone',
        'public_facility', 'park', 'sports', 'museum', 'worship',
        'accommodation', 'transport', 'food_drink',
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
     * wifi/power/wheelchair の真偽値）を受けて施設配列だけを返す。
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
        foreach (['wifi', 'power', 'wheelchair'] as $key) {
            if (($args[$key] ?? null) === true) {
                $filters[$key] = true;
            }
        }
        $result = $this->search([
            'bbox' => $bbox,
            'categoryId' => $categoryId,
            'keyword' => is_string($args['keyword'] ?? null) ? $args['keyword'] : '',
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
        foreach (['wifi', 'power', 'wheelchair'] as $key) {
            if (array_key_exists($key, $filters) && !is_bool($filters[$key])) {
                throw new InvalidArgumentException("filters.$key は真偽値で指定してください。");
            }
        }

        $taxonomy = $this->readData('taxonomy.json');
        $categories = array_column($taxonomy['categories'], null, 'id');
        if (!isset($categories[$categoryId])) {
            throw new InvalidArgumentException('指定されたカテゴリが見つかりません。');
        }
        $labels = $this->readData('labels.json');
        $response = ($this->fetch)(self::buildQuery($bbox, $categories[$categoryId]));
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
            if (($type === 'node' && !$tags) || self::isSmallUnnamedGarden($element, $tags)) {
                continue;
            }
            $attributes = self::attributes($tags);
            if ((($filters['wifi'] ?? false) && !$attributes['wifi'])
                || (($filters['power'] ?? false) && !$attributes['power'])
                || (($filters['wheelchair'] ?? false)
                    && !in_array($attributes['wheelchair'], ['yes', 'designated', 'limited'], true))) {
                continue;
            }
            $match = $keyword === '' ? 1 : self::nameMatch($tags, $normalizedKeyword);
            if ($match === 0 || ($match === 1 && count($partial) >= self::LIMIT)) {
                continue;
            }
            $derivedLabel = self::derivedLabel($tags, $labels, $categories);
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
            if ($match === 2) {
                $exact[] = $facility;
                if (count($exact) === self::LIMIT) {
                    break;
                }
            } else {
                $partial[] = $facility;
                if ($keyword === '' && count($partial) === self::LIMIT) {
                    break;
                }
            }
        }

        $facilities = array_slice(array_merge($exact, $partial), 0, self::LIMIT);
        return [
            'facilities' => $facilities,
            'meta' => [
                'count' => count($facilities),
                'timestamp_osm_base' => $response['osm3s']['timestamp_osm_base'] ?? null,
            ],
        ];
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
            $matches = array_filter($category['tags'], static function (array $rule) use ($tags): bool {
                return in_array($tags[$rule['key']] ?? null, $rule['values'], true);
            });
            if ($matches && ($category['logic'] !== 'and' || count($matches) === count($category['tags']))) {
                return $category['label'];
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

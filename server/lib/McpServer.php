<?php
require_once __DIR__ . '/MapView.php';

/**
 * MCP (Model Context Protocol) Streamable HTTP のステートレスな最小実装（プロトコル処理本体）。
 *
 * - POST で JSON-RPC 2.0 を受ける。initialize、ping、tools と resources に対応
 * - 通知（id の無いメッセージ）は応答を返さない（null を返す。入口が 202 空応答にする）
 * - セッションを持たない（ステートレス）。Mcp-Session-Id を発行しない
 *
 * 道具（tools）:
 * - list_categories   種別と種別詳細の一覧（id と label）
 * - search_facilities 範囲/近傍検索。引数は place、bbox、lat/lon/radius_m のいずれか必須
 * - add_to_book       SQLite への書き込み（Authorization: Bearer トークンが必要）
 */

final class McpServer
{
    public const PROTOCOL_VERSION_DEFAULT = '2025-03-26';
    public const SERVER_NAME = 'machi-scrapbook';
    public const SERVER_VERSION = '0.1.0';
    public const AUTH_CHALLENGE = 'Bearer resource_metadata="https://armd-01.sakura.ne.jp/.well-known/oauth-protected-resource/machi-scrapbook-server/mcp.php"';

    /** 検索結果の返す件数の上限 */
    public const MAX_RESULTS = 50;

    /**
     * 検索結果の attributes に入れる OSM タグキー。
     * tags の丸ごとを返さず、AI が読みやすい項目のみを抜く。
     * osmid（type/id）は add_to_book の導線用に attributes に含める。
     */
    private const ATTRIBUTE_KEYS = [
        'internet_access', 'power_supply', 'socket', 'wheelchair', 'cuisine',
        'opening_hours', 'phone', 'email', 'website', 'operator',
    ];

    private Closure $fetchOverpass;
    private Closure $fetchNominatim;

    public function __construct(
        private array $taxonomy,
        private SearchService $search,
        private ScrapbookDb $db,
        ?callable $fetchOverpass = null,
        ?callable $fetchNominatim = null,
    ) {
        $this->fetchOverpass = Closure::fromCallable($fetchOverpass ?? self::fetchOverpass(...));
        $this->fetchNominatim = Closure::fromCallable($fetchNominatim ?? self::fetchNominatim(...));
    }

    /**
     * JSON-RPC リクエストを処理する。
     * @param array      $request  json_decode 済みリクエスト
     * @param string|null $token   Authorization: Bearer トークン（add_to_book 用）
     * @return array|null 応答オブジェクト。通知（id なし）の場合は null（202 空応答）
     */
    public function handle(array $request, ?string $token = null): ?array
    {
        $id = $request['id'] ?? null;
        if ($id !== null && !is_scalar($id)) {
            return $this->errorResponse($id, -32600, 'InvalidRequest');
        }
        if (($request['jsonrpc'] ?? null) !== '2.0' || !is_string($request['method'] ?? null)) {
            return $this->errorResponse($id, -32600, 'InvalidRequest');
        }
        $params = $request['params'] ?? null;
        if ($params !== null && !is_array($params)) {
            return $this->errorResponse($id, -32602, 'InvalidParams');
        }

        // 通知（id の無いメッセージ）は応答を返さない
        if ($id === null) {
            return null;
        }

        $method = $request['method'];
        if ($method === 'resources/read' && !in_array($params['uri'] ?? null, MapView::URIS, true)) {
            return $this->errorResponse($id, -32002, 'ResourceNotFound');
        }
        if (!in_array($method, ['initialize', 'ping', 'tools/list', 'tools/call', 'resources/list', 'resources/read'], true)) {
            return $this->errorResponse($id, -32601, 'MethodNotFound');
        }

        $result = match ($method) {
            'initialize' => $this->handleInitialize(is_array($params) ? $params : []),
            'ping' => new stdClass(), // {}
            'tools/list' => ['tools' => $this->toolDefinitions()],
            'tools/call' => $this->handleToolsCall(is_array($params) ? $params : [], $token),
            'resources/list' => ['resources' => [MapView::resource()]],
            'resources/read' => ['contents' => [MapView::resource() + ['text' => MapView::HTML]]],
        };
        return $this->successResponse($id, $result);
    }

    /* ---------------------------------------------------------------------
     * メソッド処理
     * ------------------------------------------------------------------ */

    private function handleInitialize(array $params): array
    {
        $pv = $params['protocolVersion'] ?? null;
        return [
            'protocolVersion' => (is_string($pv) && $pv !== '') ? $pv : self::PROTOCOL_VERSION_DEFAULT,
            'capabilities' => [
                'tools' => new stdClass(),
                'resources' => new stdClass(),
                'extensions' => ['io.modelcontextprotocol/ui' => ['mimeTypes' => [MapView::MIME_TYPE]]],
            ],
            'serverInfo' => ['name' => self::SERVER_NAME, 'version' => self::SERVER_VERSION],
        ];
    }

    private function handleToolsCall(array $params, ?string $token): array
    {
        $name = $params['name'] ?? null;
        if (!is_string($name) || !in_array($name, ['list_categories', 'search_facilities', 'add_to_book', 'list_memos'], true)) {
            return $this->toolError('未知の道具です: ' . var_export($name, true));
        }
        $args = $params['arguments'] ?? [];
        if ($name === 'add_to_book') {
            return $this->executeAddToBook($args, $token);
        }
        if (!is_array($args)) {
            return $this->toolError('arguments はオブジェクトでなければなりません。');
        }
        return match ($name) {
            'list_categories' => $this->executeListCategories(),
            'search_facilities' => $this->executeSearchFacilities($args),
            'list_memos' => $this->executeListMemos($args),
        };
    }

    /* ---------------------------------------------------------------------
     * 道具の実行
     * ------------------------------------------------------------------ */

    private function executeListCategories(): array
    {
        $categories = ($this->taxonomy['categories'] ?? null);
        if (!is_array($categories)) {
            $categories = [];
        }
        // AI 向けに id/label/description だけに絞る（タグ条件は出さない）
        $trimmed = array_map(static function ($c) {
            $c = is_array($c) ? $c : [];
            $out = ['id' => $c['id'] ?? null, 'label' => $c['label'] ?? null];
            if (isset($c['description'])) {
                $out['description'] = $c['description'];
            }
            return $out;
        }, $categories);
        $groups = ($this->taxonomy['groups'] ?? null);
        return $this->toolResult([
            'groups' => is_array($groups) ? $groups : [],
            'categories' => $trimmed,
        ]);
    }

    private function executeSearchFacilities(array $args): array
    {
        $placeName = null;
        if (array_key_exists('place', $args)) {
            if (!is_string($args['place'])) {
                return $this->toolError('place には地名を文字列で指定してください。');
            }
            $place = trim($args['place']);
            // Nominatim候補は名前（name / display_name）が検索語と一致・部分一致する
            // ものだけ採用する（実測 2026-12-12: 「福岡大学」で岡山県新見市の
            // 「大穴（日咩坂鐘乳穴）」が返り、一致確認なしに採用され結果0件になった）
            $match = $place === '' ? null : self::matchPlaceCandidate($place, ($this->fetchNominatim)($place));
            if ($match === null && $place !== '') {
                // 採用できる候補が無ければ Overpass（armd-01）の名前検索へフォールバック
                $match = $this->searchPlaceByName($place);
            }
            if ($match === null) {
                // 無関係な場所で検索しない
                return $this->toolError('地名が見つかりません: ' . $place);
            }
            $placeName = $match['display_name'] ?? $place;
            $args['lat'] = (float) $match['lat'];
            $args['lon'] = (float) $match['lon'];
            $args['radius_m'] ??= 1000;
            unset($args['bbox'], $args['place']);
        }

        $bbox = $args['bbox'] ?? null;
        $hasBbox = is_array($bbox)
            && array_reduce(['south', 'west', 'north', 'east'], fn ($ok, $k) => $ok && is_numeric($bbox[$k] ?? null), true);
        $hasCenter = is_numeric($args['lat'] ?? null) && is_numeric($args['lon'] ?? null);
        $hasRadius = is_numeric($args['radius_m'] ?? null) && (float) $args['radius_m'] > 0;
        if (!$hasBbox && !($hasCenter && $hasRadius)) {
            return $this->toolError('place、bbox、lat/lon/radius_m のいずれかを指定してください。');
        }

        try {
            $results = $this->search->searchFacilities($args);
        } catch (Throwable $e) {
            return $this->toolError('検索に失敗しました: ' . $e->getMessage());
        }
        if (!is_array($results)) {
            return $this->toolError('検索サービスが不正な返り値を返しました。');
        }

        $limit = is_numeric($args['limit'] ?? null)
            ? (int) max(1, min(self::MAX_RESULTS, (float) $args['limit']))
            : self::MAX_RESULTS;
        $total = count($results);
        $facilities = array_map(fn ($f) => $this->formatFacility(is_array($f) ? $f : []), array_slice($results, 0, $limit));
        $data = [
            'center' => $hasCenter
                ? ['lat' => (float) $args['lat'], 'lon' => (float) $args['lon']]
                : ['lat' => ((float) $bbox['south'] + (float) $bbox['north']) / 2,
                   'lon' => ((float) $bbox['west'] + (float) $bbox['east']) / 2],
            'total' => $total,
            'returned' => count($facilities),
            'facilities' => $facilities,
        ];
        if ($placeName !== null) {
            $data['place_name'] = $placeName;
        }
        return $this->toolResult($data) + ['structuredContent' => $data];
    }

    private static function fetchNominatim(string $place): array
    {
        // 1件目が一致とは限らないため複数候補取的（一致する最初の候補を採用する）
        $url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=' . rawurlencode($place);
        $context = stream_context_create(['http' => [
            'user_agent' => 'machi-scrapbook-mcp/0.1',
            'timeout' => 5,
        ]]);
        $body = @file_get_contents($url, false, $context);
        $matches = $body === false ? null : json_decode($body, true);
        return is_array($matches) ? $matches : [];
    }

    /**
     * Nominatim候補のうち、名前（name / display_name）が検索語と一致・部分一致
     * する最初の候補を採用する。合わない候補は捨てる（座標が不正なものも捨てる）。
     *
     * @param mixed $candidates fetchNominatim の返り値
     */
    private static function matchPlaceCandidate(string $place, mixed $candidates): ?array
    {
        if (!is_array($candidates)) {
            return null;
        }
        $needle = self::normalizePlaceText($place);
        if ($needle === '') {
            return null;
        }
        foreach ($candidates as $candidate) {
            if (!is_array($candidate)
                || !is_numeric($candidate['lat'] ?? null) || !is_numeric($candidate['lon'] ?? null)
                || abs((float) $candidate['lat']) > 90 || abs((float) $candidate['lon']) > 180
                || !is_string($candidate['display_name'] ?? null)) {
                continue;
            }
            $name = is_string($candidate['name'] ?? null) ? $candidate['name'] : '';
            if (self::placeTextMatches($needle, $name) || self::placeTextMatches($needle, $candidate['display_name'])) {
                return $candidate;
            }
        }
        return null;
    }

    /** 比較用の正規化（小文字化・空白除去） */
    private static function normalizePlaceText(string $s): string
    {
        return preg_replace('/\s+/u', '', mb_strtolower(trim($s))) ?? '';
    }

    /** 一致・部分一致（どちらか一方がもう一方を含む）。空名の候補は常に不一致 */
    private static function placeTextMatches(string $needle, string $haystack): bool
    {
        $hay = self::normalizePlaceText($haystack);
        if ($hay === '') {
            return false;
        }
        return str_contains($hay, $needle) || str_contains($needle, $hay);
    }

    /** placeフォールバックのタイルサイズ（度）。プロキシのspan制限に収まるよう小さめ（安全側） */
    private const PLACE_FALLBACK_TILE_DEG = 2;

    /**
     * Nominatimフォールバック: Overpass（armd-01エンドポイント）で日本本土を
     * 名前の部分一致（name~検索語）で探す。日本全域を一度に取れないため
     * （プロキシのspan制限で error: bbox latitude span exceeds the configured limit
     * になる・実測 2026-12-12）、小さめのbboxのタイルに分割して順に検索し、
     * ヒットしたら打ち切る。タイルは地理中心（名古屋付近）から順に日本本土を優先する。
     * 複数ヒット時は名前が検索語に最も近いもの（前方一致優先・短い名前順）を使う。
     *
     * 背景: 本番実測 2026-12-12 で place「福岡大学」は OSM に名前が完全一致
     * する要素が無いため完全一致フォールバックだと「地名が見つかりません」
     * になっていた。
     */
    private function searchPlaceByName(string $place): ?array
    {
        // 正規表現メタ文字をエスケープしてから Overpass QL の文字列リテラル用
        // にバックスラッシュと引用符をエスケープする（どちらかを忘れると構文エラー）
        $regex = (string) preg_replace('/[\\\\.+*?()\[\]^${}|]/', '\\\\$0', $place);
        $pattern = str_replace(['\\', '"'], ['\\\\', '\\"'], $regex);
        foreach (self::japanFallbackTiles() as [$south, $west, $north, $east]) {
            $bbox = $south . ',' . $west . ',' . $north . ',' . $east;
            $query = '[out:json][timeout:15];nwr["name"~"' . $pattern . '", i](' . $bbox . ');out center 20;';
            try {
                $response = ($this->fetchOverpass)($query);
            } catch (Throwable $e) {
                // そのタイルの取得に失敗しても候補なしと扱わず、次のタイルへ進む
                continue;
            }
            // エラー応答（errorキー）も候補なしとしては扱わず、次のタイルへ進む
            if (!is_array($response) || isset($response['error'])) {
                continue;
            }
            $best = self::pickPlaceMatch($place, is_array($response['elements'] ?? null) ? $response['elements'] : []);
            if ($best !== null) {
                return $best;
            }
        }
        return null;
    }

    /**
     * 日本本土（北海道・本州・四国・九州のおおよその範囲: 31°N–46°N, 129°E–146°E）を
     * PLACE_FALLBACK_TILE_DEG 刻みの bbox タイルに分け、地理中心（名古屋付近）からの
     * 距離が近い順（＝日本本土を優先する）に並べる。
     *
     * @return list<array{0:float,1:float,2:float,3:float}> [south, west, north, east]
     */
    private static function japanFallbackTiles(): array
    {
        $step = self::PLACE_FALLBACK_TILE_DEG;
        $tiles = [];
        for ($south = 31.0; $south < 46.0; $south += $step) {
            $north = min($south + $step, 46.0);
            for ($west = 129.0; $west < 146.0; $west += $step) {
                $east = min($west + $step, 146.0);
                $tiles[] = [
                    'bbox' => [$south, $west, $north, $east],
                    // 名古屋（35.7, 137.0）からの中心距離（日本中の地理中心に近く本土優先）
                    'dist' => (($south + $north) / 2 - 35.7) ** 2 + (($west + $east) / 2 - 137.0) ** 2,
                ];
            }
        }
        usort($tiles, static fn (array $a, array $b): int => $a['dist'] <=> $b['dist']);
        return array_map(static fn (array $t): array => $t['bbox'], $tiles);
    }

    /** 要素から名前が検索語に最も近いもの（前方一致優先・短い名前順）を選ぶ */
    private static function pickPlaceMatch(string $place, array $elements): ?array
    {
        $needle = self::normalizePlaceText($place);
        $best = null;
        $bestPrefix = false;
        $bestLen = PHP_INT_MAX;
        foreach ($elements as $el) {
            if (!is_array($el)) {
                continue;
            }
            $name = is_string($el['tags']['name'] ?? null) ? $el['tags']['name'] : '';
            if ($name === '') {
                continue;
            }
            $lat = $el['lat'] ?? ($el['center']['lat'] ?? null);
            $lon = $el['lon'] ?? ($el['center']['lon'] ?? null);
            if (!is_numeric($lat) || !is_numeric($lon) || abs((float) $lat) > 90 || abs((float) $lon) > 180) {
                continue;
            }
            $norm = self::normalizePlaceText($name);
            $prefix = $needle !== '' && str_starts_with($norm, $needle);
            $len = mb_strlen($norm);
            // 前方一致を優先し、同じ条件なら短い名前（検索語に最も近い）を選ぶ
            if ($best === null
                || ($prefix && !$bestPrefix)
                || ($prefix === $bestPrefix && $len < $bestLen)) {
                $best = ['lat' => $lat, 'lon' => $lon];
                $bestPrefix = $prefix;
                $bestLen = $len;
            }
        }
        return $best;
    }

    /** 施設を AI が読む形に整える: name / label / lat / lon / attributes のみ */
    private function formatFacility(array $f): array
    {
        $tags = (isset($f['tags']) && is_array($f['tags'])) ? $f['tags'] : [];
        $attributes = [];
        foreach (self::ATTRIBUTE_KEYS as $key) {
            if (array_key_exists($key, $tags)) {
                $attributes[$key] = $tags[$key];
            }
        }
        // add_to_book 導線用: osmid（type/id）を attributes に含める
        if (is_string($f['type'] ?? null) && is_numeric($f['id'] ?? null)) {
            $attributes['osmid'] = $f['type'] . '/' . $f['id'];
        }

        return [
            'name' => is_string($f['name'] ?? null) ? $f['name'] : '',
            'label' => is_string($f['label'] ?? null) ? $f['label'] : '',
            'lat' => is_numeric($f['lat'] ?? null) ? (float) $f['lat'] : null,
            'lon' => is_numeric($f['lon'] ?? null) ? (float) $f['lon'] : null,
            'distance_m' => is_numeric($f['distance_m'] ?? null) ? (int) $f['distance_m'] : null,
            'direction' => is_string($f['direction'] ?? null) ? $f['direction'] : null,
            'attributes' => $attributes,
        ];
    }

    private function executeListMemos(array $args): array
    {
        $userid = $args['userid'] ?? null;
        if ((!is_string($userid) && !is_int($userid)) || $userid === '') {
            return $this->toolError('userid を指定してください。');
        }
        $book = is_string($args['book'] ?? null) ? $args['book'] : null;
        $bookKey = is_string($args['book_key'] ?? null) ? $args['book_key'] : null;
        try {
            $osmId = preg_match('/^[0-9]+$/D', (string) $userid)
                ? filter_var(ltrim((string) $userid, '0'), FILTER_VALIDATE_INT)
                : ($this->db->findUserByDisplayName($userid)['osm_id'] ?? null);
            $items = $osmId ? $this->db->listMemosByOwner((int) $osmId) : [];
        } catch (PDOException $e) {
            return $this->toolError('登録一覧の取得に失敗しました。');
        }

        $books = [];
        $memos = [];
        $total = 0;
        foreach ($items as $item) {
            $bookName = $item['book_name'];
            $key = $item['book_key'];
            if (($book !== null && $book !== $bookName) || ($bookKey !== null && $bookKey !== $key)) {
                continue;
            }
            if (!isset($books[$key])) {
                $books[$key] = ['book' => $bookName, 'book_key' => $key, 'count' => 0,
                    'public_map_url' => 'https://machi-scrapbook.openacrossbase.net/map/?userid='
                        . rawurlencode((string) $userid) . '&book_key=' . rawurlencode($key)];
            }
            $books[$key]['count']++;
            $total++;

            if (count($memos) < 200) {
                $memo = [
                    'name' => $item['name'],
                    'osmid' => $item['osmid'],
                    'book' => $bookName,
                    'memo' => $item['memo'],
                    'lat' => isset($item['latitude']) ? (float) $item['latitude'] : null,
                    'lon' => isset($item['longitude']) ? (float) $item['longitude'] : null,
                ];
                if (isset($item['rating'])) {
                    $memo['rating'] = (string) $item['rating'];
                }
                $memos[] = $memo;
            }
        }

        return $this->toolResult([
            'userid' => (string) $userid,
            'public_map_url' => 'https://machi-scrapbook.openacrossbase.net/map/?userid=' . rawurlencode((string) $userid),
            'total' => $total,
            'books' => array_values($books),
            'memos' => $memos,
        ]);
    }

    private function executeAddToBook(mixed $args, ?string $token): array
    {
        if ($token === null || $token === '') {
            return $this->authError('認証が必要です。Authorization: Bearer <token> を付けてください。');
        }

        try {
            $user = $this->db->verifyAuthToken($token);
            if ($user === null) {
                return $this->authError('認証が必要です。Bearer トークンが無効か期限切れです。');
            }
            if (!is_array($args)) {
                return $this->toolError('arguments はオブジェクトでなければなりません。');
            }
            $type = $args['type'] ?? null;
            $id = $args['id'] ?? null;
            if (!is_string($type) || !in_array($type, ['node', 'way', 'relation'], true)) {
                return $this->toolError('type は node / way / relation のいずれでなければなりません。');
            }
            if ((!is_int($id) && !is_string($id)) || filter_var($id, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) === false) {
                return $this->toolError('id は正の整数でなければなりません。');
            }
            $osmid = $type . '/' . (int) $id;
            $bookName = is_string($args['book'] ?? null) ? $args['book'] : '';
            $owner = (int) $user['osm_id'];
            $facility = $this->lookupFacility($type, (int) $id);
            if ($facility === []) {
                $facility = $this->lookupFacility($type, (int) $id);
            }
            $fields = $facility;
            if (($fields['name'] ?? '') === '' && is_string($args['name'] ?? null)) {
                $fields['name'] = $args['name'];
            }
            if (!isset($fields['latitude']) && is_numeric($args['lat'] ?? null) && is_numeric($args['lon'] ?? null)) {
                $fields['latitude'] = (float) $args['lat'];
                $fields['longitude'] = (float) $args['lon'];
            }
            if (is_string($args['memo'] ?? null)) {
                $fields['memo'] = $args['memo'];
            }
            $rating = $args['rating'] ?? null;
            if (is_int($rating) && $rating >= 1 && $rating <= 5) {
                $fields['rating'] = $rating;
            }

            $pdo = $this->db->pdo();
            // 冊子の名前解決とメモ登録を同じ書き込みトランザクションで行う。
            $pdo->exec('BEGIN IMMEDIATE');
            try {
                $book = null;
                foreach ($this->db->listBooks($owner, false) as $candidate) {
                    if ($candidate['name'] === $bookName) {
                        $book = $candidate;
                        break;
                    }
                }
                if ($book === null) {
                    $key = substr(sha1($owner . ':' . $bookName), 0, 12);
                    // 同じキーの冊子が改名済みなら、その冊子を上書きしない。
                    if ($this->db->getBook($owner, $key) !== null) {
                        throw new RuntimeException('冊子キーが重複しています。');
                    }
                    $book = $this->db->upsertBook($owner, $key, ['name' => $bookName, 'is_public' => 1]);
                }
                $created = $this->db->upsertMemo((int) $book['id'], $osmid, $fields);
                $pdo->exec('COMMIT');
            } catch (Throwable $e) {
                $pdo->exec('ROLLBACK');
                throw $e;
            }
        } catch (RuntimeException $e) {
            return $this->toolError('冊子への書き込みに失敗しました。');
        }

        return $this->toolResult([
            'osmid' => $osmid,
            'created' => $created,
            'enriched' => $facility !== [],
            'book' => $book['name'],
            'public_map_url' => 'https://machi-scrapbook.openacrossbase.net/map/?userid='
                . rawurlencode((string) ($user['display_name'] ?? '')) . '&book_key=' . rawurlencode($book['book_key']),
        ]);
    }

    private function lookupFacility(string $type, int $id): array
    {
        try {
            $response = ($this->fetchOverpass)("[out:json][timeout:15];{$type}({$id});out body center;");
            $elements = $response['elements'] ?? null;
            if (!is_array($elements)) {
                return [];
            }
            foreach ($elements as $element) {
                if (($element['type'] ?? null) !== $type || ($element['id'] ?? null) !== $id) {
                    continue;
                }
                $position = $type === 'node' ? $element : ($element['center'] ?? []);
                if (!is_numeric($position['lat'] ?? null) || !is_numeric($position['lon'] ?? null)) {
                    return [];
                }
                $tags = is_array($element['tags'] ?? null) ? $element['tags'] : [];
                return [
                    'name' => is_string($tags['name'] ?? null) ? $tags['name'] : '',
                    'latitude' => (float) $position['lat'],
                    'longitude' => (float) $position['lon'],
                    'tags_json' => json_encode((object) $tags, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                ];
            }
        } catch (Exception $e) {
            // 施設情報の取得に失敗してもメモは登録する。
        }
        return [];
    }

    private static function fetchOverpass(string $query): array
    {
        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/x-www-form-urlencoded\r\nConnection: close\r\n",
            'content' => http_build_query(['data' => $query]),
            'timeout' => 20,
            'follow_location' => 0,
        ]]);
        $body = @file_get_contents('https://armd-01.sakura.ne.jp/api/interpreter', false, $context);
        $response = $body === false ? null : json_decode($body, true, 512, JSON_THROW_ON_ERROR);
        return is_array($response) ? $response : [];
    }

    /* ---------------------------------------------------------------------
     * 道具定義（tools/list）
     * ------------------------------------------------------------------ */

    private function toolDefinitions(): array
    {
        return [
            [
                'name' => 'list_categories',
                'annotations' => ['readOnlyHint' => true],
                'securitySchemes' => [['type' => 'noauth']],
                'description' => '施設種別と種別詳細の一覧（id と label）を取得する。',
                'inputSchema' => ['type' => 'object', 'properties' => new stdClass(), 'additionalProperties' => false],
            ],
            [
                'name' => 'search_facilities',
                'annotations' => ['readOnlyHint' => true],
                '_meta' => [
                    'ui' => ['resourceUri' => MapView::URI],
                    'ui/resourceUri' => MapView::URI,
                ],
                'securitySchemes' => [['type' => 'noauth']],
                'description' => '施設を検索する。駅名・地名の周辺を探す場合は座標を推測せず place に地名を渡すこと。place は bbox と lat/lon より優先され、radius_m の省略時は1000m。bbox（{south, west, north, east}）または lat/lon/radius_m でも範囲を指定でき、category_id・keyword・wifi/power/wheelchair（bool）で絞り込める。点字ブロックのある場所を探す場合は必ず tactile_paving: true を指定すること（指定しないと未記録の歩道が大量に混ざる）。barrier_only: true でバリアフリー要素のある施設に絞り込める。結果は中心（lat/lon、bbox の場合はその中心）から近い順で、各施設に distance_m（中心からの直線距離m）が付く。limit は返却件数の上限（整数 1〜50、省略時 50）。利用者が「5軒」と指定した場合は limit: 5 を指定する。総件数は total、実際の返却件数は returned に含まれる。利用者への説明では way 番号などのIDをそのまま出さず、中心からの方角（direction）と距離（distance_m）、近くの目印で場所を伝え。',
                'inputSchema' => [
                    'type' => 'object',
                    'properties' => [
                        'place' => ['type' => 'string'],
                        'bbox' => [
                            'type' => 'object',
                            'properties' => [
                                'south' => ['type' => 'number'],
                                'west' => ['type' => 'number'],
                                'north' => ['type' => 'number'],
                                'east' => ['type' => 'number'],
                            ],
                            'required' => ['south', 'west', 'north', 'east'],
                            'additionalProperties' => false,
                        ],
                        'lat' => ['type' => 'number'],
                        'lon' => ['type' => 'number'],
                        'radius_m' => ['type' => 'number'],
                        'limit' => ['type' => 'integer', 'minimum' => 1, 'maximum' => self::MAX_RESULTS, 'default' => self::MAX_RESULTS,
                            'description' => '返却件数の上限。利用者が「5軒」と指定した場合は 5。'],
                        'category_id' => ['type' => 'string'],
                        'keyword' => ['type' => 'string'],
                        'wifi' => ['type' => 'boolean'],
                        'power' => ['type' => 'boolean'],
                        'wheelchair' => ['type' => 'boolean'],
                        'tactile_paving' => ['type' => 'boolean'],
                        'barrier_only' => ['type' => 'boolean'],
                    ],
                ],
            ],
            [
                'name' => 'add_to_book',
                'securitySchemes' => [['type' => 'oauth2', 'scopes' => []]],
                'description' => 'OSM 施設（node/way/relation）をまちのスクラップブックの冊子に追加する。認証トークン（Authorization: Bearer）が必要。検索結果から追加する場合は name・lat・lon も一緒に渡すこと（補完の予備）。',
                'inputSchema' => [
                    'type' => 'object',
                    'properties' => [
                        'type' => ['type' => 'string', 'enum' => ['node', 'way', 'relation']],
                        'id' => ['type' => 'integer'],
                        'memo' => ['type' => 'string'],
                        'rating' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 5],
                        'book' => ['type' => 'string'],
                        'name' => ['type' => 'string'],
                        'lat' => ['type' => 'number'],
                        'lon' => ['type' => 'number'],
                    ],
                    'required' => ['type', 'id'],
                ],
            ],
            [
                'name' => 'list_memos',
                'annotations' => ['readOnlyHint' => true],
                'securitySchemes' => [['type' => 'noauth']],
                'description' => '指定ユーザーの公開登録（冊子とメモ）一覧を取得する。userid（OSM 表示名または ID）必須、book（冊子名）または book_key で絞り込める。公開冊子のみ（非公開・未同期の冊子は含まれない）。',
                'inputSchema' => [
                    'type' => 'object',
                    'properties' => [
                        'userid' => ['type' => ['string', 'integer']],
                        'book' => ['type' => 'string'],
                        'book_key' => ['type' => 'string'],
                    ],
                    'required' => ['userid'],
                ],
            ],
        ];
    }

    /* ---------------------------------------------------------------------
     * 応答ヘルパー
     * ------------------------------------------------------------------ */

    private function successResponse(mixed $id, mixed $result): array
    {
        return ['jsonrpc' => '2.0', 'id' => $id, 'result' => $result];
    }

    private function errorResponse(mixed $id, int $code, string $message): array
    {
        return ['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $code, 'message' => $message]];
    }

    private function toolResult(mixed $data): array
    {
        return [
            'content' => [[
                'type' => 'text',
                'text' => json_encode($data, JSON_UNESCAPED_UNICODE),
            ]],
            'isError' => false,
        ];
    }

    private function authError(string $message): array
    {
        return $this->toolError($message) + [
            '_meta' => ['mcp/www_authenticate' => [
                self::AUTH_CHALLENGE . ', error="invalid_token", error_description="Sign in to add to a book"',
            ]],
        ];
    }

    private function toolError(string $message): array
    {
        return [
            'content' => [['type' => 'text', 'text' => $message]],
            'isError' => true,
        ];
    }
}

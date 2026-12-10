<?php
/**
 * MCP (Model Context Protocol) Streamable HTTP のステートレスな最小実装（プロトコル処理本体）。
 *
 * - POST で JSON-RPC 2.0 を受ける。対応メソッド: initialize / ping / tools/list / tools/call
 * - 通知（id の無いメッセージ）は応答を返さない（null を返す。入口が 202 空応答にする）
 * - セッションを持たない（ステートレス）。Mcp-Session-Id を発行しない
 *
 * 道具（tools）:
 * - list_categories   種別と種別詳細の一覧（id と label）
 * - search_facilities 範囲/近傍検索。引数は bbox または lat/lon/radius_m のどちらか必須
 * - add_to_book       CMM への書き込み（Authorization: Bearer トークンが必要）
 */

final class McpServer
{
    public const PROTOCOL_VERSION_DEFAULT = '2025-03-26';
    public const SERVER_NAME = 'machi-scrapbook';
    public const SERVER_VERSION = '0.1.0';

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

    public function __construct(
        private array $taxonomy,
        private SearchService $search,
        private CmmClient $cmm,
    ) {}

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
        if (!in_array($method, ['initialize', 'ping', 'tools/list', 'tools/call'], true)) {
            return $this->errorResponse($id, -32601, 'MethodNotFound');
        }

        $result = match ($method) {
            'initialize' => $this->handleInitialize(is_array($params) ? $params : []),
            'ping' => new stdClass(), // {}
            'tools/list' => ['tools' => $this->toolDefinitions()],
            'tools/call' => $this->handleToolsCall(is_array($params) ? $params : [], $token),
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
            'capabilities' => ['tools' => new stdClass()], // {"tools": {}}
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
        if (!is_array($args)) {
            return $this->toolError('arguments はオブジェクトでなければなりません。');
        }
        return match ($name) {
            'list_categories' => $this->executeListCategories(),
            'search_facilities' => $this->executeSearchFacilities($args),
            'add_to_book' => $this->executeAddToBook($args, $token),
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
        $bbox = $args['bbox'] ?? null;
        $hasBbox = is_array($bbox)
            && array_reduce(['south', 'west', 'north', 'east'], fn ($ok, $k) => $ok && is_numeric($bbox[$k] ?? null), true);
        $hasCenter = is_numeric($args['lat'] ?? null) && is_numeric($args['lon'] ?? null)
            && is_numeric($args['radius_m'] ?? null) && (float) $args['radius_m'] > 0;
        if (!$hasBbox && !$hasCenter) {
            return $this->toolError('bbox または lat/lon/radius_m のいずれかを指定してください。');
        }

        try {
            $results = $this->search->searchFacilities($args);
        } catch (Throwable $e) {
            return $this->toolError('検索に失敗しました: ' . $e->getMessage());
        }
        if (!is_array($results)) {
            return $this->toolError('検索サービスが不正な返り値を返しました。');
        }

        $total = count($results);
        $facilities = array_map(fn ($f) => $this->formatFacility(is_array($f) ? $f : []), array_slice($results, 0, self::MAX_RESULTS));
        return $this->toolResult([
            'total' => $total,
            'returned' => count($facilities),
            'facilities' => $facilities,
        ]);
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
            'attributes' => $attributes,
        ];
    }

    private function executeListMemos(array $args): array
    {
        $userid = $args['userid'] ?? null;
        if (!is_string($userid) || $userid === '') {
            return $this->toolError('userid を指定してください。');
        }
        $book = is_string($args['book'] ?? null) ? $args['book'] : null;
        $bookKey = is_string($args['book_key'] ?? null) ? $args['book_key'] : null;
        try {
            $items = $this->cmm->fetchActivities($userid, $book, $bookKey);
        } catch (CmmClientException $e) {
            return $this->toolError('登録一覧の取得に失敗しました: ' . $e->getMessage());
        }

        $books = [];
        $memos = [];
        foreach ($items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $bookName = is_string($item['book'] ?? null) ? $item['book'] : '';
            $key = $bookName . "\0" . (is_string($item['book_key'] ?? null) ? $item['book_key'] : '');
            if (!isset($books[$key])) {
                $books[$key] = ['book' => $bookName, 'book_key' => $item['book_key'] ?? null, 'count' => 0];
            }
            $books[$key]['count']++;

            if (count($memos) < 200) {
                $tags = [];
                if (is_string($item['tags'] ?? null)) {
                    $decoded = json_decode($item['tags'], true);
                    $tags = is_array($decoded) ? $decoded : [];
                } elseif (is_array($item['tags'] ?? null)) {
                    $tags = $item['tags'];
                }
                $memo = [
                    'name' => is_string($item['name'] ?? null) ? $item['name'] : '',
                    'osmid' => is_string($item['osmid'] ?? null) ? $item['osmid'] : null,
                    'book' => $bookName,
                    'memo' => is_string($item['memo'] ?? null) ? $item['memo'] : '',
                    'lat' => is_numeric($item['latitude'] ?? null) ? (float) $item['latitude'] : null,
                    'lon' => is_numeric($item['longitude'] ?? null) ? (float) $item['longitude'] : null,
                ];
                if (isset($tags['rating'])) {
                    $memo['rating'] = $tags['rating'];
                }
                $memos[] = $memo;
            }
        }

        return $this->toolResult([
            'userid' => $userid,
            'total' => count($items),
            'books' => array_values($books),
            'memos' => $memos,
        ]);
    }

    private function executeAddToBook(array $args, ?string $token): array
    {
        $type = $args['type'] ?? null;
        $id = $args['id'] ?? null;
        if (!is_string($type) || !in_array($type, ['node', 'way', 'relation'], true)) {
            return $this->toolError('type は node / way / relation のいずれでなければなりません。');
        }
        if (!is_numeric($id)) {
            return $this->toolError('id は数値でなければなりません。');
        }
        if ($token === null || $token === '') {
            return $this->toolError('認証が必要です。Authorization: Bearer <token> を付けてください。');
        }

        // CMM Activity 作成値（フロントの memoToActivity と同じ流儀: 意味のない値は送らない）
        $create = [
            'osmid' => $type . '/' . (int) $id,
            'memo' => is_string($args['memo'] ?? null) ? $args['memo'] : '',
            'book' => is_string($args['book'] ?? null) ? $args['book'] : '',
        ];
        $rating = $args['rating'] ?? null;
        if (is_numeric($rating) && (int) $rating === $rating && (int) $rating >= 1 && (int) $rating <= 5) {
            $create['rating'] = (string) (int) $rating;
        }

        try {
            $resp = $this->cmm->writeBatch($token, ['creates' => [$create], 'updates' => [], 'deletes' => []]);
        } catch (CmmClientException $e) {
            return $this->toolError('CMM への書き込みに失敗しました: ' . $e->getMessage());
        }

        $created = (isset($resp['created'][0]) && is_array($resp['created'][0])) ? $resp['created'][0] : null;
        return $this->toolResult(['osmid' => $create['osmid'], 'created' => $created]);
    }

    /* ---------------------------------------------------------------------
     * 道具定義（tools/list）
     * ------------------------------------------------------------------ */

    private function toolDefinitions(): array
    {
        return [
            [
                'name' => 'list_categories',
                'description' => '施設種別と種別詳細の一覧（id と label）を取得する。',
                'inputSchema' => ['type' => 'object', 'properties' => new stdClass(), 'additionalProperties' => false],
            ],
            [
                'name' => 'search_facilities',
                'description' => '施設を検索する。bbox（{south, west, north, east}）または lat/lon/radius_m のどちらかを指定し、category_id・keyword・wifi/power/wheelchair（bool）で絞り込める。最大 50 件を返す（総件数は total に含まれる）。',
                'inputSchema' => [
                    'type' => 'object',
                    'properties' => [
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
                        'category_id' => ['type' => 'string'],
                        'keyword' => ['type' => 'string'],
                        'wifi' => ['type' => 'boolean'],
                        'power' => ['type' => 'boolean'],
                        'wheelchair' => ['type' => 'boolean'],
                    ],
                ],
            ],
            [
                'name' => 'add_to_book',
                'description' => 'OSM 施設（node/way/relation）をまちのスクラップブック（CMM）に追加する。CMM 認証トークン（Authorization: Bearer）が必要。',
                'inputSchema' => [
                    'type' => 'object',
                    'properties' => [
                        'type' => ['type' => 'string', 'enum' => ['node', 'way', 'relation']],
                        'id' => ['type' => 'integer'],
                        'memo' => ['type' => 'string'],
                        'rating' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 5],
                        'book' => ['type' => 'string'],
                    ],
                    'required' => ['type', 'id'],
                ],
            ],
            [
                'name' => 'list_memos',
                'description' => '指定ユーザーの公開登録（冊子とメモ）一覧を取得する。userid 必須、book（冊子名）または book_key で絞り込める。公開冊子のみ（非公開・未同期の冊子は含まれない）。',
                'inputSchema' => [
                    'type' => 'object',
                    'properties' => [
                        'userid' => ['type' => 'string'],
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

    private function toolError(string $message): array
    {
        return [
            'content' => [['type' => 'text', 'text' => $message]],
            'isError' => true,
        ];
    }
}

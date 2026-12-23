<?php
/**
 * システム管理 API（admin.php）— 管理画面 第1段の土台。
 *
 * 全エンドポイント Bearer 認証必須。認証は通るが管理者でない場合は 403。
 * （GET ?action=me だけは非管理者でも 200 で is_admin=false を返す。
 *   画面側の「自分は管理者か」の判定に使う）
 *
 * 管理者の定義:
 * - 環境変数 SCRAPBOOK_ADMIN_OSM_IDS（カンマ区切りの OSM ID）は常に管理者。
 *   テーブルが空でも初期管理者で締め出さない（source: 'env'）。
 * - admins テーブルの行は管理者追加 API で登録する（source: 'table'）。
 *
 * アクション:
 * - GET ?action=me:                        { userid, osm_id, is_admin }
 * - GET ?action=admins:                    { admins: [ { osm_id, display_name, source, ... } ] }
 * - POST ?action=admins { osm_id, display_name? }: 管理者追加（既存なら冪等に成功）
 * - DELETE ?action=admins&osm_id=...:      管理者削除（テーブル由来のみ。
 *                                          環境変数由来と最後の1人は削除不可）
 * - GET ?action=stats:                     集計（冊子・施設カード・ユーザー・
 *                                          施設種別・都道府県）
 * - GET ?action=guild:                     local 施設（osmid が 'local/' のメモ）の一覧と
 *                                          未解決絞り込み＋guild 解決状態
 * - GET ?action=users:                     ユーザー一覧（{ users: [ { osm_id, display_name } ] }）
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';
require_once __DIR__ . '/../lib/SearchService.php';
require_once __DIR__ . '/../lib/GuildResolveClient.php';

class AdminApi
{
    private ScrapbookDb $db;

    /** @var callable|null guild 照会（(string[] $uuids): ?array）。null なら GuildResolveClient を使う（スモークテストではスタブに差し替える） */
    private $guildResolver;

    public function __construct(ScrapbookDb $db, ?callable $guildResolver = null)
    {
        $this->db = $db;
        $this->guildResolver = $guildResolver;
    }

    /* ------------------------------------------------------------------ */
    /* 管理者判定                                                          */
    /* ------------------------------------------------------------------ */

    /**
     * 環境変数 SCRAPBOOK_ADMIN_OSM_IDS の管理者 OSM ID 一覧。
     * カンマ区切り。空・不正な要素は無視して重複を除く。
     * @return int[]
     */
    public static function envAdminIds(): array
    {
        $raw = getenv('SCRAPBOOK_ADMIN_OSM_IDS') ?: '';
        $ids = [];
        foreach (explode(',', $raw) as $part) {
            $part = trim($part);
            if ($part !== '' && ctype_digit($part)) {
                $ids[] = (int) $part;
            }
        }
        return array_values(array_unique($ids));
    }

    /**
     * OSM ID の管理者由来を返す。'env'（環境変数由来）/ 'table'（テーブル由来）/
     * null（管理者ではない）。両方にいる場合は 'env' を優先する。
     */
    public function adminSource(int $osmId): ?string
    {
        if (in_array($osmId, self::envAdminIds(), true)) {
            return 'env';
        }
        return $this->db->findAdmin($osmId) !== null ? 'table' : null;
    }

    /**
     * Bearer トークンから管理者ユーザーを解決する。
     * 成功時は null を返さず、[null, null] の代わり [200?, ...] を
     * 第一要素にステータス、第二要素にユーザー行を返す。失敗時は
     * [ステータス, ['error' => ...]] 形式の [ステータス, ペイロード, null] を返す。
     *
     * @return array{0: int, 1: ?array, 2: ?array} [ステータス, エラーペイロード, ユーザー行]
     */
    private function requireAdmin(?string $bearer): array
    {
        if ($bearer === null) {
            return [401, ['error' => '認証が必要です'], null];
        }
        $user = $this->db->verifyAuthToken($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です'], null];
        }
        $osmId = (int) $user['osm_id'];
        if ($this->adminSource($osmId) === null) {
            return [403, ['error' => '管理者のみ利用できます'], null];
        }
        return [0, null, $user];
    }

    /* ------------------------------------------------------------------ */
    /* アクション                                                          */
    /* ------------------------------------------------------------------ */

    /** GET ?action=me: 自分の情報と管理者かどうか（非管理者でも 200） */
    public function me(?string $bearer): array
    {
        if ($bearer === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $user = $this->db->verifyAuthToken($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        return [200, [
            'userid' => $user['display_name'],
            'osm_id' => (int) $user['osm_id'],
            'is_admin' => $this->adminSource((int) $user['osm_id']) !== null,
        ]];
    }

    /**
     * GET ?action=admins: 管理者一覧。環境変数由来（source: 'env'）と
     * テーブル由来（source: 'table'）が分かる形。同じ OSM ID が両方にいる場合は
     * env を優先し、テーブル行の補足情報（created_at 等）は付ける。
     */
    public function listAdmins(?string $bearer): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        return [200, ['admins' => $this->adminListView()]];
    }

    /** 管理者一覧の共通形（一覧整形）。 */
    private function adminListView(): array
    {
        $byOsmId = [];
        foreach ($this->db->listAdmins() as $row) {
            $byOsmId[(int) $row['osm_id']] = [
                'osm_id' => (int) $row['osm_id'],
                'display_name' => (string) $row['display_name'],
                'source' => 'table',
                'added_by_osm_id' => $row['added_by_osm_id'] !== null ? (int) $row['added_by_osm_id'] : null,
                'created_at' => $row['created_at'],
            ];
        }
        foreach (self::envAdminIds() as $osmId) {
            $existing = $byOsmId[$osmId] ?? null;
            // 表示名は users テーブル → 既存テーブル行の順で補う
            $name = '';
            $stmt = $this->db->pdo()->prepare('SELECT display_name FROM users WHERE osm_id = ?');
            $stmt->execute([$osmId]);
            $displayName = $stmt->fetchColumn();
            if (is_string($displayName) && $displayName !== '') {
                $name = $displayName;
            } elseif ($existing !== null && $existing['display_name'] !== '') {
                $name = $existing['display_name'];
            }
            $byOsmId[$osmId] = [
                'osm_id' => $osmId,
                'display_name' => $name,
                'source' => 'env',
                'added_by_osm_id' => $existing['added_by_osm_id'] ?? null,
                'created_at' => $existing['created_at'] ?? null,
            ];
        }
        // テーブル由来は登録順、環境変数由来は env_admin_ids の並びの後に
        $adminIds = array_column($this->db->listAdmins(), 'osm_id');
        $out = [];
        foreach ($adminIds as $osmId) {
            $out[] = $byOsmId[(int) $osmId];
        }
        foreach (self::envAdminIds() as $osmId) {
            if (!in_array($osmId, array_column($out, 'osm_id'), true)) {
                $out[] = $byOsmId[$osmId];
            }
        }
        return $out;
    }

    /**
     * POST ?action=admins { osm_id, display_name? }: 管理者を追加する。
     * 既存なら冪等に成功する（display_name だけ更新）。
     */
    public function addAdmin(?string $bearer, array $body): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        $osmId = $body['osm_id'] ?? null;
        if (!is_int($osmId) && !(is_string($osmId) && ctype_digit($osmId))) {
            return [400, ['error' => 'osm_id は正の整数で指定してください']];
        }
        $osmId = (int) $osmId;
        if ($osmId <= 0) {
            return [400, ['error' => 'osm_id は正の整数で指定してください']];
        }
        $displayName = isset($body['display_name']) && is_string($body['display_name'])
            ? trim($body['display_name'])
            : '';
        if ($displayName === '') {
            // users テーブルに同名ユーザーがいれば表示名を補う
            $stmt = $this->db->pdo()->prepare('SELECT display_name FROM users WHERE osm_id = ?');
            $stmt->execute([$osmId]);
            $fromUsers = $stmt->fetchColumn();
            if (is_string($fromUsers)) {
                $displayName = $fromUsers;
            }
        }
        $this->db->addAdmin($osmId, $displayName, (int) $user['osm_id']);
        return [200, ['admins' => $this->adminListView()]];
    }

    /**
     * DELETE ?action=admins&osm_id=...: 管理者を削除する。
     * - 環境変数由来（SCRAPBOOK_ADMIN_OSM_IDS）は削除不可（エラー）
     * - 削除後、実効的な管理者が0人になる操作は不可（最後の1人は削除できない）
     */
    public function deleteAdmin(?string $bearer, int $osmId): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        if (in_array($osmId, self::envAdminIds(), true)) {
            return [400, ['error' => '環境変数由来の管理者は削除できません']];
        }
        if ($this->db->findAdmin($osmId) === null) {
            return [404, ['error' => '管理者が見つかりません']];
        }
        // 実効的な管理者数（env ∪ table）から削除後の数を数える
        $effective = self::envAdminIds();
        foreach ($this->db->listAdmins() as $row) {
            $id = (int) $row['osm_id'];
            if ($id !== $osmId && !in_array($id, $effective, true)) {
                $effective[] = $id;
            }
        }
        if ($effective === []) {
            return [400, ['error' => '最後の管理者は削除できません']];
        }
        $this->db->removeAdmin($osmId);
        return [200, ['admins' => $this->adminListView()]];
    }

    /* ------------------------------------------------------------------ */
    /* GET ?action=users                                                    */
    /* ------------------------------------------------------------------ */

    /** ユーザー一覧（osm_id と表示名）。運用状況の対象選択などに使う。 */
    public function users(?string $bearer): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        $rows = $this->db->pdo()->query(
            'SELECT osm_id, display_name FROM users ORDER BY display_name ASC'
        )->fetchAll();
        return [200, ['users' => array_map(static fn (array $row) => [
            'osm_id' => (int) $row['osm_id'],
            'display_name' => (string) $row['display_name'],
        ], $rows)]];
    }

    /* GET ?action=stats                                                    */
    /* ------------------------------------------------------------------ */

    /** 集計。冊子（公開/非公開内訳）・施設カード・ユーザーのトータルと
     *  ユーザー別・施設種別別（taxonomy）・地域別都道府県（メモ座標）を返す。 */
    public function stats(?string $bearer): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        $pdo = $this->db->pdo();

        // 冊子（削除済みは数えない）
        $bookRow = $pdo->query(
            'SELECT COUNT(*) AS total,
                    SUM(CASE WHEN is_public = 1 THEN 1 ELSE 0 END) AS public_count
             FROM books WHERE deleted_at IS NULL'
        )->fetch();
        $booksTotal = (int) $bookRow['total'];
        $booksPublic = (int) $bookRow['public_count'];

        // 施設カード（メモ・削除済みは数えない）
        $memosTotal = (int) $pdo->query('SELECT COUNT(*) FROM memos WHERE deleted_at IS NULL')->fetchColumn();

        // ユーザー数
        $usersTotal = (int) $pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();

        // ユーザー別（冊子数・施設カード数、多い順）
        $perUser = $pdo->query(
            'SELECT u.osm_id, u.display_name,
                    (SELECT COUNT(*) FROM books b
                      WHERE b.owner_osm_id = u.osm_id AND b.deleted_at IS NULL) AS book_count,
                    (SELECT COUNT(*) FROM memos m
                      JOIN books b2 ON b2.id = m.book_id
                      WHERE b2.owner_osm_id = u.osm_id AND m.deleted_at IS NULL) AS memo_count
             FROM users u
             ORDER BY (book_count + memo_count) DESC, u.display_name ASC'
        )->fetchAll();

        // 施設種別別（メモの tags_json を taxonomy で分類。判定不能は「その他」）
        $taxonomy = $this->readData('taxonomy.json');
        $categoryLabels = [];
        foreach ($taxonomy['categories'] as $cat) {
            $categoryLabels[$cat['id']] = $cat['label'];
        }
        $categoryCounts = [];
        $otherCount = 0;
        $memoTags = $pdo->query('SELECT tags_json FROM memos WHERE deleted_at IS NULL')->fetchAll(PDO::FETCH_COLUMN);
        foreach ($memoTags as $tagsJson) {
            $tags = [];
            if (is_string($tagsJson) && $tagsJson !== '') {
                $decoded = json_decode($tagsJson, true);
                if (is_array($decoded)) {
                    $tags = $decoded;
                }
            }
            $categoryId = SearchService::categoryIdForTags($tags, $taxonomy);
            if ($categoryId === null) {
                $otherCount++;
            } else {
                $categoryCounts[$categoryId] = ($categoryCounts[$categoryId] ?? 0) + 1;
            }
        }
        $categories = [];
        foreach (array_keys($categoryCounts) as $id) {
            if (!isset($categoryLabels[$id])) {
                continue;
            }
            $categories[] = ['id' => $id, 'label' => $categoryLabels[$id], 'count' => $categoryCounts[$id]];
        }
        // 件数の多い順（同数なら taxonomy の並び順）。最後にその他
        usort($categories, static fn ($a, $b) => $b['count'] <=> $a['count']);
        $categories[] = ['id' => 'other', 'label' => 'その他', 'count' => $otherCount];

        // 地域別都道府県（メモ座標から判定。座標なし・対象外は「不明」）
        $prefBboxes = $this->readData('prefbboxes.json');
        $prefCounts = [];
        $unknownPref = 0;
        $memoCoords = $pdo->query(
            'SELECT latitude, longitude FROM memos WHERE deleted_at IS NULL'
        )->fetchAll();
        foreach ($memoCoords as $row) {
            $pref = $row['latitude'] !== null && $row['longitude'] !== null
                ? self::prefectureForPoint((float) $row['latitude'], (float) $row['longitude'], $prefBboxes)
                : null;
            if ($pref === null) {
                $unknownPref++;
            } else {
                $prefCounts[$pref] = ($prefCounts[$pref] ?? 0) + 1;
            }
        }
        $prefectures = [];
        foreach ($prefCounts as $pref => $count) {
            $prefectures[] = ['prefecture' => $pref, 'count' => $count];
        }
        usort($prefectures, static fn ($a, $b) => $b['count'] <=> $a['count']);
        $prefectures[] = ['prefecture' => '不明', 'count' => $unknownPref];

        return [200, [
            'totals' => [
                'books' => ['total' => $booksTotal, 'public' => $booksPublic, 'private' => $booksTotal - $booksPublic],
                'memos' => $memosTotal,
                'users' => $usersTotal,
            ],
            'users' => array_map(static fn (array $row) => [
                'osm_id' => (int) $row['osm_id'],
                'display_name' => (string) $row['display_name'],
                'book_count' => (int) $row['book_count'],
                'memo_count' => (int) $row['memo_count'],
            ], $perUser),
            'categories' => $categories,
            'prefectures' => $prefectures,
        ]];
    }

    /**
     * 座標点が入る都道府県を返す。
     * 自治体 bbox の含むものから最小面積のものを採用する（詳細優先）。
     * どれにも入らなければ null（「不明」）。
     *
     * @param array $prefBboxes prefbboxes.json の中身
     */
    public static function prefectureForPoint(float $lat, float $lon, array $prefBboxes): ?string
    {
        $best = null;
        $bestArea = null;
        foreach ($prefBboxes['municipalities'] ?? [] as $m) {
            $bbox = $m['bbox'] ?? null;
            if (!is_array($bbox) || count($bbox) !== 4) {
                continue;
            }
            [$south, $west, $north, $east] = array_map('floatval', $bbox);
            if ($lat < $south || $lat > $north || $lon < $west || $lon > $east) {
                continue;
            }
            $area = ($north - $south) * ($east - $west);
            if ($bestArea === null || $area < $bestArea) {
                $bestArea = $area;
                $best = $m['prefecture'] ?? null;
            }
        }
        return is_string($best) && $best !== '' ? $best : null;
    }

    /* ------------------------------------------------------------------ */
    /* GET ?action=guild                                                    */
    /* ------------------------------------------------------------------ */

    /**
     * local 施設（osmid が 'local/' で始まるメモ）の一覧と未解決絞り込み。
     * guild（OSM Mappers Guild）への解決確認ができればその結果を resolved /
     * resolved_osm_id に含め、確認できない場合は guild_check: 'unavailable' と
     * して全て未解決扱いにする。
     */
    public function guild(?string $bearer, bool $unresolvedOnly = false): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        $rows = $this->db->pdo()->query(
            "SELECT m.id, m.osmid, m.name, m.created_at, m.latitude, m.longitude,
                    b.book_key, b.name AS book_name, u.display_name AS owner_display_name
             FROM memos m
             JOIN books b ON b.id = m.book_id
             JOIN users u ON u.osm_id = b.owner_osm_id
             WHERE m.osmid LIKE 'local/%' AND m.deleted_at IS NULL
             ORDER BY m.created_at DESC, m.id DESC"
        )->fetchAll();

        // guild への解決状態確認。無応答（null）なら unverifiable → 全件未解決
        $uuids = [];
        $byUuid = [];
        foreach ($rows as $row) {
            $uuid = substr((string) $row['osmid'], strlen('local/'));
            if ($uuid === '') {
                continue;
            }
            $uuids[] = $uuid;
            $byUuid[$uuid] = (int) $row['id'];
        }
        $resolvedByMemo = [];
        $check = 'unavailable';
        if ($uuids !== []) {
            $resolver = $this->guildResolver ?? [GuildResolveClient::class, 'resolve'];
            $mappings = $resolver($uuids);
            if (is_array($mappings)) {
                $check = 'ok';
                foreach ($mappings as $m) {
                    if (!is_array($m) || !isset($m['external_id'], $m['osm_type'], $m['osm_id'])) {
                        continue;
                    }
                    $memoId = $byUuid[$m['external_id']] ?? null;
                    if ($memoId !== null) {
                        $resolvedByMemo[$memoId] = $m['osm_type'] . '/' . $m['osm_id'];
                    }
                }
            }
        }

        $facilities = [];
        $unresolved = [];
        foreach ($rows as $row) {
            $memoId = (int) $row['id'];
            $resolvedOsmId = $resolvedByMemo[$memoId] ?? null;
            $entry = [
                'memo_id' => $memoId,
                'name' => (string) $row['name'],
                'book_key' => (string) $row['book_key'],
                'book_name' => (string) $row['book_name'],
                'owner_display_name' => (string) $row['owner_display_name'],
                'created_at' => (string) $row['created_at'],
                'osmid' => (string) $row['osmid'],
                // guild 確定済みの OSM ID（未確定なら null）
                'resolved_osm_id' => $resolvedOsmId,
                'resolved' => $resolvedOsmId !== null,
            ];
            $facilities[] = $entry;
            if ($resolvedOsmId === null) {
                $unresolved[] = $entry;
            }
        }
        // ?unresolved=1 のときは一覧を未解決絞り込みにする
        if ($unresolvedOnly) {
            $facilities = $unresolved;
        }
        return [200, [
            // 'ok': guild に確認済み / 'unavailable': 確認できず全て未解決扱い
            'guild_check' => $check,
            'facilities' => $facilities,
            'unresolved' => $unresolved,
        ]];
    }

    /* ------------------------------------------------------------------ */

    public function operations(?string $bearer, mixed $osmId): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        if ($osmId !== null && filter_var($osmId, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) === false) {
            return [400, ['error' => 'OSM ユーザー ID は正の整数で指定してください']];
        }
        return [200, (new AdminOperations($this->db->pdo()))->overview($osmId === null ? null : (int) $osmId)];
    }

    public function repair(?string $bearer, array $body): array
    {
        [$status, $error, $user] = $this->requireAdmin($bearer);
        if ($user === null) {
            return [$status, $error];
        }
        $memoId = $body['memo_id'] ?? null;
        $issue = $body['issue'] ?? null;
        if (!is_int($memoId) || $memoId <= 0 || !in_array($issue, ['coordinates', 'rating'], true)) {
            return [400, ['error' => '施設カード ID と修整する項目を指定してください']];
        }
        $operations = new AdminOperations($this->db->pdo());
        if (!$operations->repair((int) $user['osm_id'], $memoId, $issue)) {
            return [409, ['error' => '修整対象が変わりました。一覧を更新してください']];
        }
        return [200, ['repaired' => true]];
    }

    private function readData(string $filename): array
    {
        $path = __DIR__ . '/../data/' . $filename;
        $json = json_decode((string) file_get_contents($path), true);
        if (!is_array($json)) {
            throw new RuntimeException("$filename を読めません: $path");
        }
        return $json;
    }
}

/* ---- 実 HTTP エンドポイント（スモークテスト・他エンドポイントからの require では実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')
    && realpath(__FILE__) === realpath($_SERVER['SCRIPT_FILENAME'] ?? '')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new AdminApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $action = isset($_GET['action']) && is_string($_GET['action']) ? $_GET['action'] : '';
    try {
        if ($method === 'GET') {
            $bearer = HttpUtil::bearerToken();
            [$status, $payload] = match ($action) {
                'me' => $api->me($bearer),
                'admins' => $api->listAdmins($bearer),
                'users' => $api->users($bearer),
                'stats' => $api->stats($bearer),
                'operations' => $api->operations($bearer, $_GET['osm_id'] ?? null),
                'guild' => $api->guild(
                    $bearer,
                    isset($_GET['unresolved']) && $_GET['unresolved'] !== '0' && $_GET['unresolved'] !== 'false'
                ),
                default => [404, ['error' => '不明な action です']],
            };
        } elseif ($method === 'POST') {
            [$status, $payload] = match ($action) {
                'admins', '' => $api->addAdmin(HttpUtil::bearerToken(), HttpUtil::jsonBody()),
                'repair' => $api->repair(HttpUtil::bearerToken(), HttpUtil::jsonBody()),
                default => [404, ['error' => '不明な action です']],
            };
        } elseif ($method === 'DELETE') {
            $osmId = isset($_GET['osm_id']) && is_string($_GET['osm_id']) && ctype_digit($_GET['osm_id'])
                ? (int) $_GET['osm_id']
                : 0;
            if ($osmId <= 0) {
                $status = 400;
                $payload = ['error' => 'osm_id は正の整数で指定してください'];
            } else {
                [$status, $payload] = $api->deleteAdmin(HttpUtil::bearerToken(), $osmId);
            }
        } else {
            $status = 405;
            $payload = ['error' => 'GET・POST・DELETE で呼び出してください'];
        }
    } catch (Throwable $e) {
        error_log('Admin API: ' . $e->getMessage());
        $status = 500;
        $payload = ['error' => 'サーバーエラーが発生しました'];
    }
    header('Cache-Control: no-store');
    HttpUtil::sendJson($payload, $status);
}
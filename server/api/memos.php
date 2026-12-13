<?php
/**
 * メモ API（memos.php）。
 *
 * - GET ?user=<表示名または osm_id>&book_key=<key>: その公開冊子のメモ一覧（削除済み除く）。
 *   冊子が非公開または存在しなければ 404。
 * - GET ?user=<...>: その利用者の公開冊子すべてのメモ（削除済み除く）。
 *   各行に book_key / book_name を含む。
 * - GET（Bearer あり、user なし）: 自分の全メモ（非公開冊子含む・削除済み除く）
 *   ＋自分の全冊子メタ情報を { books: [...], memos: [...] } で返す（同期の取得側）。
 *
 * メモの形: { id, osmid, name, memo, rating, tags（オブジェクト）, latitude, longitude,
 *             book_key, book_name, created_at, updated_at, is_local }
 *
 * 手動追加施設（公開マップにも表示する）:
 * - osmid が 'local/<UUID>' 形式のメモは手動追加施設（OSM ID 無し）で、
 *   is_local=true で返る。非公開冊子のものは公開取得には出ない。
 * - 公開取得時に OSM Mappers Guild の確定済みマッピングを照会し、
 *   確定していれば osmid を '<osm_type>/<osm_id>' に切り替えて通常の施設として返す。
 *   guild への照会間引きは冊子ごと 24 時間（books.guild_checked_at）。
 *   guild が無応答でも表示を止めず、手動追加のまま返す。
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';
require_once __DIR__ . '/../lib/GuildResolveClient.php';

class MemosApi
{
    /** guild 紐付け解決の照会間引き（冊子ごとの前回確認からの経過時間） */
    private const GUILD_RECHECK_SECONDS = 86400;

    private ScrapbookDb $db;

    /** @var callable|null guild 照会（(string[] $uuids): ?array）。null なら GuildResolveClient を使う（スモークテストではスタブに差し替える） */
    private $guildResolver;

    public function __construct(ScrapbookDb $db, ?callable $guildResolver = null)
    {
        $this->db = $db;
        $this->guildResolver = $guildResolver;
    }

    /**
     * 公開冊子内の手動追加施設の guild 紐付け解決を行う。
     * - 前回確認（books.guild_checked_at）から 24 時間以内なら再照会しない
     * - 照会に失敗（null）した場合は何もしない（手動追加のまま表示を続ける）
     * - 確定済みのものだけ osmid を '<osm_type>/<osm_id>' に切り替える。
     *   切り替えは追加ではなく置換なので、切り替え後に同じ施設が二重表示になることはない
     * - 照会成功・失敗にかかわらず確認日時を更新する（無応答の guild を
     *   リクエストごとに追いかけないため）
     */
    private function resolveLocalFacilities(array $book): void
    {
        $bookId = (int) $book['id'];
        $locals = $this->db->listLocalMemosByBook($bookId);
        if ($locals === []) {
            return;
        }
        $checkedAt = $book['guild_checked_at'] ?? null;
        if (is_string($checkedAt) && $checkedAt !== ''
            && time() - strtotime($checkedAt) < self::GUILD_RECHECK_SECONDS) {
            return; // 前回確認から 24 時間以内: guild へ問い合わせない
        }
        $uuids = [];
        $byUuid = [];
        foreach ($locals as $row) {
            $uuid = substr((string) $row['osmid'], strlen('local/'));
            if ($uuid === '') {
                continue;
            }
            $uuids[] = $uuid;
            $byUuid[$uuid] = $row;
        }
        if ($uuids === []) {
            return;
        }

        $resolver = $this->guildResolver ?? [GuildResolveClient::class, 'resolve'];
        $mappings = $resolver($uuids);
        if (is_array($mappings)) {
            foreach ($mappings as $m) {
                if (!is_array($m) || !isset($m['external_id'], $m['osm_type'], $m['osm_id'])) {
                    continue;
                }
                $uuid = $m['external_id'];
                if (!isset($byUuid[$uuid])) {
                    continue; // 今回照会していない UUID の結果は無視
                }
                $this->db->switchMemoOsmid(
                    (int) $byUuid[$uuid]['id'],
                    (string) $byUuid[$uuid]['osmid'],
                    $m['osm_type'] . '/' . $m['osm_id']
                );
            }
        }
        // 無応答（null）でも確認日時を更新して間引く（表示は手動追加のまま）
        $this->db->touchBookGuildCheckedAt($bookId);
    }

    /** ?user&book_key 指定: 公開冊子のメモ一覧 */
    public function listByBook(?string $user, ?string $bookKey): array
    {
        if ($user === null || trim($user) === '' || $bookKey === null || trim($bookKey) === '') {
            return [400, ['error' => 'user と book_key は必須です']];
        }
        $u = HttpUtil::resolveUser($this->db, $user);
        if ($u === null) {
            return [404, ['error' => '利用者が見つかりません']];
        }
        $book = $this->db->getBook((int) $u['osm_id'], $bookKey);
        if ($book === null || $book['deleted_at'] !== null || (int) $book['is_public'] !== 1) {
            return [404, ['error' => '冊子が見つからないか非公開です']];
        }
        $this->resolveLocalFacilities($book);
        $rows = $this->db->listMemosByBook((int) $book['id']);
        $memos = [];
        foreach ($rows as $row) {
            $memos[] = HttpUtil::memoView($row + ['book_key' => $book['book_key'], 'book_name' => $book['name']]);
        }
        return [200, ['memos' => $memos]];
    }

    /** ?user 指定: 公開冊子すべてのメモ一覧 */
    public function listByOwner(?string $user): array
    {
        if ($user === null || trim($user) === '') {
            return [400, ['error' => 'user は必須です']];
        }
        $u = HttpUtil::resolveUser($this->db, $user);
        if ($u === null) {
            return [404, ['error' => '利用者が見つかりません']];
        }
        // 公開冊子のうち手動追加を含む冊子だけ guild 解決を確認する（間引きは冊子ごと）
        foreach ($this->db->listBooks((int) $u['osm_id'], true) as $book) {
            $this->resolveLocalFacilities($book);
        }
        $rows = $this->db->listMemosByOwner((int) $u['osm_id'], true, false);
        return [200, ['memos' => array_map([HttpUtil::class, 'memoView'], $rows)]];
    }

    /** Bearer あり・user なし: 自分の全メモ＋全冊子メタ情報（同期の取得側） */
    public function mine(?string $bearer): array
    {
        if ($bearer === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $user = $this->db->verifyAuthToken($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $osmId = (int) $user['osm_id'];
        return [200, [
            'deleted_books' => $this->db->deletedBookKeys($osmId),
            'books' => array_map([HttpUtil::class, 'bookView'], $this->db->listBooks($osmId, false)),
            'memos' => array_map([HttpUtil::class, 'memoView'], $this->db->listMemosByOwner($osmId, false, false)),
        ]];
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new MemosApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method !== 'GET') {
            $status = 405;
            $payload = ['error' => 'GET で呼び出してください'];
        } else {
            $bearer = HttpUtil::bearerToken();
            $user = isset($_GET['user']) && is_string($_GET['user']) ? $_GET['user'] : null;
            $bookKey = isset($_GET['book_key']) && is_string($_GET['book_key']) ? $_GET['book_key'] : null;
            if ($user !== null || $bookKey !== null) {
                [$status, $payload] = $api->listByBook($user, $bookKey);
            } elseif ($bearer !== null) {
                [$status, $payload] = $api->mine($bearer);
            } else {
                [$status, $payload] = [400, ['error' => 'user クエリまたは Authorization が必要です']];
            }
        }
    } catch (Throwable $e) {
        $status = 500;
        $payload = ['error' => 'サーバーエラーが発生しました'];
    }
    HttpUtil::sendJson($payload, $status);
}
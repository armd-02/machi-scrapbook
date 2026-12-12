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
 *             book_key, book_name, created_at, updated_at }
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';

class MemosApi
{
    public function __construct(private ScrapbookDb $db)
    {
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
<?php
/**
 * 冊子 API（books.php）。
 *
 * - GET ?user=<表示名または osm_id>: その利用者の公開冊子一覧（探索用フィルタ付き）。
 *   利用者が存在しなければ 404。
 * - GET（user なし）: 全利用者の公開冊子一覧（探索用）。
 * - POST（Bearer 必須）{ book_key, name?, description?, theme?, is_public? }:
 *   自分の冊子を upsert して返す。book_key は必須（英数と -_ のみ・64文字以内）。
 *
 * 各冊子の形: { book_key, name, description, theme, is_public, memo_count, owner_display_name, updated_at }
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';

class BooksApi
{
    public function __construct(private ScrapbookDb $db)
    {
    }

    /** 公開冊子一覧。$user が指定されればその利用者の公開冊子だけ */
    public function listPublic(?string $user = null): array
    {
        if ($user !== null && trim($user) !== '') {
            $u = HttpUtil::resolveUser($this->db, $user);
            if ($u === null) {
                return [404, ['error' => '利用者が見つかりません']];
            }
            $rows = $this->db->listBooks((int) $u['osm_id'], true);
        } else {
            $rows = $this->db->listBooks(null, true);
        }
        return [200, ['books' => array_map([HttpUtil::class, 'bookView'], $rows)]];
    }

    /** 自分の冊子 upsert（Bearer 必須） */
    public function upsertMine(?string $bearer, array $body): array
    {
        if ($bearer === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $user = $this->db->verifyAuthToken($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $bookKey = $body['book_key'] ?? null;
        if (!is_string($bookKey) || !HttpUtil::isValidBookKey($bookKey)) {
            return [400, ['error' => 'book_key は必須で、英数字と - _ のみ・64文字以内で指定してください']];
        }
        $fields = [];
        foreach (['name', 'description'] as $key) {
            if (isset($body[$key]) && is_scalar($body[$key])) {
                $fields[$key] = (string) $body[$key];
            }
        }
        if (array_key_exists('theme', $body)) {
            if (!in_array($body['theme'], HttpUtil::BOOK_THEMES, true)) {
                return [400, ['error' => '冊子のテーマが不正です']];
            }
            $fields['theme'] = $body['theme'];
        }
        if (array_key_exists('is_public', $body)) {
            $fields['is_public'] = $body['is_public'] ? 1 : 0;
        }
        $book = $this->db->upsertBook((int) $user['osm_id'], $bookKey, $fields);
        if ($book['deleted_at'] !== null) {
            return [409, ['error' => 'この冊子は削除されています']];
        }
        $book['owner_display_name'] = $user['display_name'];
        $book['memo_count'] = count($this->db->listMemosByBook((int) $book['id']));
        return [200, ['book' => HttpUtil::bookView($book)]];
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new BooksApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') {
            [$status, $payload] = $api->listPublic(isset($_GET['user']) && is_string($_GET['user']) ? $_GET['user'] : null);
        } elseif ($method === 'POST') {
            [$status, $payload] = $api->upsertMine(HttpUtil::bearerToken(), HttpUtil::jsonBody());
        } else {
            $status = 405;
            $payload = ['error' => 'GET または POST で呼び出してください'];
        }
    } catch (Throwable $e) {
        $status = 500;
        $payload = ['error' => 'サーバーエラーが発生しました'];
    }
    HttpUtil::sendJson($payload, $status);
}
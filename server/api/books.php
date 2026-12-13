<?php
/**
 * 冊子 API（books.php）。
 *
 * - GET ?user=<表示名または osm_id>: その利用者の公開冊子一覧（探索用フィルタ付き）。
 *   利用者が存在しなければ 404。
 * - GET（user なし）: 全利用者の公開冊子一覧（探索用）。公開マップ（/map/）
 *   の一覧表示がこのアクションを使う。各行は公開URLに必要な userid
 *   （owner_display_name）と book_key を含む。
 *   ?rater_token=<匿名トークン> または Bearer トークンがあれば、各行に
 *   自分の評価（my_rating）も含める（評価の平均 rating_avg と件数 rating_count は常時）。
 * - POST（Bearer 必須）{ book_key, name?, description?, theme?, is_public? }:
 *   自分の冊子を upsert して返す。book_key は必須（英数と -_ のみ・64文字以内）。
 *
 * 各冊子の形: { book_key, name, description, theme, is_public, memo_count, owner_display_name, updated_at,
 *              rating_avg, rating_count, my_rating }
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

    /**
     * 公開冊子一覧。$user が指定されればその利用者の公開冊子だけ。
     * $bearer（ログイン中トークン）または $raterToken（匿名評価トークン）が
     * あれば、各行に自分の評価 my_rating を含める。
     */
    public function listPublic(?string $user = null, ?string $bearer = null, ?string $raterToken = null): array
    {
        if ($user !== null && trim($user) !== '') {
            $u = HttpUtil::resolveUser($this->db, $user);
            if ($u === null) {
                return [404, ['error' => '利用者が見つかりません']];
            }
            $rows = $this->db->listBooks((int) $u['osm_id'], true, self::raterKey($this->db, $bearer, $raterToken));
        } else {
            $rows = $this->db->listBooks(null, true, self::raterKey($this->db, $bearer, $raterToken));
        }
        return [200, ['books' => array_map([HttpUtil::class, 'bookView'], $rows)]];
    }

    /**
     * 評価者の rater_key を解決する。Bearer が有効ならユーザーID由来、
     * なければ妥当な匿名トークン由来、どちらも無ければ null（my_rating 不明）。
     */
    public static function raterKey(ScrapbookDb $db, ?string $bearer, ?string $raterToken): ?string
    {
        if ($bearer !== null) {
            $user = $db->verifyAuthToken($bearer);
            if ($user !== null) {
                return HttpUtil::raterKey((int) $user['osm_id'], null);
            }
        }
        if ($raterToken !== null && HttpUtil::isValidRaterToken($raterToken)) {
            return HttpUtil::raterKey(null, $raterToken);
        }
        return null;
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

/* ---- 実 HTTP エンドポイント（スモークテスト・他エンドポイントからの require では実行されない） ---- */
// ratings.php 等が/books.php を require しても二重実行されないよう、自分のエントリ時のみ実行する
if (!defined('SCRAPBOOK_API_SMOKE')
    && realpath(__FILE__) === realpath($_SERVER['SCRIPT_FILENAME'] ?? '')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new BooksApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') {
            [$status, $payload] = $api->listPublic(
                isset($_GET['user']) && is_string($_GET['user']) ? $_GET['user'] : null,
                HttpUtil::bearerToken(),
                isset($_GET['rater_token']) && is_string($_GET['rater_token']) ? $_GET['rater_token'] : null
            );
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
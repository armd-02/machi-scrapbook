<?php
/**
 * 冊子評価 API（ratings.php）。
 *
 * - POST { user, book_key, stars, rater_token? }（Bearer は任意）:
 *   公開冊子に☆1〜5 の評価を登録/更新する。同一評価者（rater_key）の
 *   再評価は上書き。更新後の平均と件数を返す。
 *
 * 評価者識別（rater_key は sha256 ハッシュのみを保存。平文は保存しない）:
 *   - ログイン中（Bearer トークンあり）: ユーザーID由来のキー。
 *   - 未ログイン: クライアントが localStorage に保持する匿名トークン
 *     （rater_token・UUID等）を送り、そのハッシュを rater_key とする。
 *
 * エラー: stars が 1〜5 の整数でない / 公開冊子以外 / 利用者・冊子不明 /
 * 評価者識別子の欠落はすべてエラー（400 / 401 / 404）。
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';
require_once __DIR__ . '/books.php';

class RatingsApi
{
    public function __construct(private ScrapbookDb $db)
    {
    }

    /** 公開冊子の評価を登録/更新する */
    public function rate(?string $bearer, array $body): array
    {
        // 所有者特定（公開マップの一覧行から user + book_key で評価する）
        $user = isset($body['user']) && is_string($body['user']) ? HttpUtil::resolveUser($this->db, $body['user']) : null;
        if ($user === null) {
            return [404, ['error' => '利用者が見つかりません']];
        }
        $bookKey = $body['book_key'] ?? null;
        if (!is_string($bookKey) || !HttpUtil::isValidBookKey($bookKey)) {
            return [400, ['error' => 'book_key は必須で、英数字と - _ のみ・64文字以内で指定してください']];
        }
        $book = $this->db->getBook((int) $user['osm_id'], $bookKey);
        if ($book === null || $book['deleted_at'] !== null) {
            return [404, ['error' => '冊子が見つかりません']];
        }
        if ((int) $book['is_public'] !== 1) {
            return [403, ['error' => '公開冊子のみ評価できます']];
        }

        // stars は 1〜5 の整数（JSON の数値、または整数値の文字列を受け付ける）
        $stars = $body['stars'] ?? null;
        if (is_string($stars) && preg_match('/^[1-5]$/', $stars) === 1) {
            $stars = (int) $stars;
        }
        if (!is_int($stars) || $stars < 1 || $stars > 5) {
            return [400, ['error' => 'stars は 1〜5 の整数で指定してください']];
        }

        // 評価者識別（Bearer が有効ならユーザーID由来。無ければ匿名トークン必須）
        $raterKey = BooksApi::raterKey($this->db, $bearer, null);
        if ($bearer !== null && $raterKey === null) {
            return [401, ['error' => '認証が必要です']];
        }
        if ($raterKey === null) {
            $raterToken = $body['rater_token'] ?? null;
            if (!is_string($raterToken) || !HttpUtil::isValidRaterToken($raterToken)) {
                return [400, ['error' => '評価者識別用の rater_token が必要です']];
            }
            $raterKey = HttpUtil::raterKey(null, $raterToken);
        }

        $bookId = (int) $book['id'];
        $this->db->upsertRating($bookId, $raterKey, $stars);
        $stats = $this->db->ratingStats($bookId);
        return [200, ['rating' => [
            'book_key' => $bookKey,
            'avg' => $stats['avg'],
            'count' => $stats['count'],
            'my_rating' => $stars,
        ]]];
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new RatingsApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method !== 'POST') {
            $status = 405;
            $payload = ['error' => 'POST で呼び出してください'];
        } else {
            [$status, $payload] = $api->rate(HttpUtil::bearerToken(), HttpUtil::jsonBody());
        }
    } catch (Throwable $e) {
        $status = 500;
        $payload = ['error' => 'サーバーエラーが発生しました'];
    }
    HttpUtil::sendJson($payload, $status);
}
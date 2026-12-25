<?php
/**
 * 実績 API（achievements.php）。Bearer 認証必須。
 *
 * - GET: 自分の実績を { achievements: { [id]: { unlockedAt } } } で返す。
 * - POST { achievements: { [id]: { unlockedAt } } }:
 *   未登録の実績だけをサーバーに追加する（既存は上書きしない）。
 *   移行の一括取り込みと通常の記録追加を同じ入口で扱う。
 *   不正な実績ID・不正な unlockedAt の項目は無視して続行する。
 *
 * 実績データの形（クライアント src/utils/achievements.js と同じ）:
 *   { [実績ID]: { unlockedAt: ISO文字列 } }
 *   実績IDは first-memo 等の固定IDと first-memo-in-<市町村名> の動的ID。
 *
 * 未認証（Bearer なし・無効）は 401。
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';

class AchievementsApi
{
    /** 実績IDの最大長（first-memo-in-<市町村名> 用の余裕を持たせる） */
    private const MAX_ID_LENGTH = 100;

    public function __construct(private ScrapbookDb $db)
    {
    }

    /**
     * 実績IDの妥当性判定。文字列で、空でなく、制御文字を含まず、
     * 最大長以内。市町村名は日本語（漢字・かな等）も含まれ得るため
     * Unicode の任意の文字を許可し、制御文字・空列のみ弾く。
     */
    public static function isValidAchievementId(string $id): bool
    {
        return $id !== '' && mb_strlen($id) <= self::MAX_ID_LENGTH
            && preg_match('/^[^\p{C}\p{Z}]+$/u', $id) === 1;
    }

    /**
     * unlockedAt（ISO8601 日付文字列）の妥当性判定。
     * 例: 2026-12-25T12:00:00Z / 2026-12-25T21:00:00+09:00 / 2026-12-25
     */
    public static function isValidUnlockedAt(mixed $value): bool
    {
        if (!is_string($value) || $value === '') {
            return false;
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/', $value) !== 1) {
            return false;
        }
        return strtotime(str_replace(' ', 'T', $value)) !== false;
    }

    /** Bearer トークンを検証する。有効なら users の行、無効なら null */
    private function authenticate(?string $bearer): ?array
    {
        if ($bearer === null) {
            return null;
        }
        return $this->db->verifyAuthToken($bearer);
    }

    /** GET: 自分の実績を { [id]: { unlockedAt } } の形で返す */
    public function list(?string $bearer): array
    {
        $user = $this->authenticate($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        return [200, ['achievements' => $this->view((int) $user['osm_id'])]];
    }

    /**
     * POST: { achievements: { [id]: { unlockedAt } } } を受け取り、
     * 未登録のものだけ追加する（既存は上書きしない）。
     * 不正なID・日付の項目は無視する。
     */
    public function record(?string $bearer, array $body): array
    {
        $user = $this->authenticate($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $items = $body['achievements'] ?? null;
        if (!is_array($items)) {
            return [400, ['error' => 'achievements はオブジェクトで指定してください']];
        }

        $new = [];
        foreach ($items as $id => $entry) {
            // JSON の数値キーが PHP では int になるため文字列へ戻す
            if (is_int($id)) {
                $id = (string) $id;
            }
            if (!is_string($id) || !self::isValidAchievementId($id)) {
                continue; // 不正なIDは黙って無視
            }
            $unlockedAt = is_array($entry) ? ($entry['unlockedAt'] ?? null) : null;
            if (!self::isValidUnlockedAt($unlockedAt)) {
                continue; // 不正な日付は黙って無視
            }
            $new[$id] = $unlockedAt;
        }
        $this->db->addAchievementsIfAbsent((int) $user['osm_id'], $new);
        return [200, ['achievements' => $this->view((int) $user['osm_id'])]];
    }

    /** DB 行を { [id]: { unlockedAt } } の形に整形する */
    private function view(int $osmId): array
    {
        $out = [];
        foreach ($this->db->listAchievements($osmId) as $row) {
            $out[(string) $row['achievement_id']] = ['unlockedAt' => (string) $row['unlocked_at']];
        }
        return $out;
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new AchievementsApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method !== 'GET' && $method !== 'POST') {
            [$status, $payload] = [405, ['error' => 'GET か POST で呼び出してください']];
        } elseif ($method === 'GET') {
            [$status, $payload] = $api->list(HttpUtil::bearerToken());
        } else {
            [$status, $payload] = $api->record(HttpUtil::bearerToken(), HttpUtil::jsonBody());
        }
    } catch (Throwable $e) {
        $status = 500;
        $payload = ['error' => 'サーバーエラーが発生しました'];
    }
    HttpUtil::sendJson($payload, $status);
}

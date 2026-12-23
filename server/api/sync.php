<?php
/**
 * 同期 API（sync.php）。
 *
 * POST（Bearer 必須）
 * {
 *   books:   [{book_key, name, description, theme, is_public}],
 *   creates: [{book_key, osmid, name, memo, rating, tags, latitude, longitude}],
 *   updates: [{id, book_key, osmid, name, memo, rating, tags, latitude, longitude}],
 *   deletes: [id, ...],
 *   deleted_books: [book_key, ...]
 * }
 * - books を先に upsert する（creates/updates の book_key 解決のため）。
 * - creates/updates は upsertMemo で反映し、結果の id を返す。
 *   手動追加施設（OSM ID を持たない施設）は osmid を 'local/<UUID>' 形式で送る。
 *   名前・座標・種別（tags）・メモはその他のフィールドと同じ形で保存される。
 * - deletes は自分のメモのみ論理削除。他人の id は無視する。
 * - tags はオブジェクトで受け取り tags_json に保存する。
 *
 * 応答: { created: [{osmid, book_key, id}], updated: [...], deleted: [id...] }
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';

class SyncApi
{
    public function __construct(private ScrapbookDb $db)
    {
    }

    public function sync(?string $bearer, array $body): array
    {
        if ($bearer === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $user = $this->db->verifyAuthToken($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $osmId = (int) $user['osm_id'];
        $operations = new AdminOperations($this->db->pdo());
        $pdo = $this->db->pdo();
        $pdo->beginTransaction();
        try {
            $result = $this->applySync($osmId, $body);
            if ($result[0] === 200) {
                $operations->recordSync($osmId, 200);
                $pdo->commit();
                return $result;
            }
            $pdo->rollBack();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            try {
                $operations->recordSync($osmId, 500);
            } catch (Throwable $logError) {
                error_log('Scrapbook sync activity: ' . $logError->getMessage());
            }
            throw $error;
        }
        $operations->recordSync($osmId, $result[0], $result[1]['error']);
        return $result;
    }

    private function applySync(int $osmId, array $body): array
    {

        $deletedBooks = $body['deleted_books'] ?? [];
        if (!is_array($deletedBooks)) {
            return [400, ['error' => 'deleted_books は冊子キーの配列で指定してください']];
        }
        foreach ($deletedBooks as $key) {
            if (!is_string($key) || !HttpUtil::isValidBookKey($key)) {
                return [400, ['error' => 'deleted_books の book_key が不正です']];
            }
        }
        foreach (array_unique($deletedBooks) as $key) {
            $this->db->softDeleteBook($osmId, $key);
        }

        // 1. 冊子を先に upsert（book_key 解決のため）
        foreach ((array) ($body['books'] ?? []) as $book) {
            if (!is_array($book)) {
                continue;
            }
            $key = $book['book_key'] ?? null;
            if (!is_string($key) || !HttpUtil::isValidBookKey($key)) {
                return [400, ['error' => 'books の book_key が不正です（英数字と - _ のみ・64文字以内）']];
            }
            $fields = [];
            foreach (['name', 'description'] as $field) {
                if (isset($book[$field]) && is_scalar($book[$field])) {
                    $fields[$field] = (string) $book[$field];
                }
            }
            if (array_key_exists('theme', $book)) {
                if (!in_array($book['theme'], HttpUtil::BOOK_THEMES, true)) {
                    return [400, ['error' => '冊子のテーマが不正です']];
                }
                $fields['theme'] = $book['theme'];
            }
            if (array_key_exists('is_public', $book)) {
                $fields['is_public'] = $book['is_public'] ? 1 : 0;
            }
            $this->db->upsertBook($osmId, $key, $fields);
        }

        // 2. creates / updates を upsertMemo で反映
        [$created, $error] = $this->applyMemoItems($osmId, (array) ($body['creates'] ?? []), true);
        if ($error !== null) {
            return $error;
        }
        [$updated, $error] = $this->applyMemoItems($osmId, (array) ($body['updates'] ?? []), false);
        if ($error !== null) {
            return $error;
        }

        // 3. deletes は自分のメモのみ論理削除（他人の id は無視）
        $deleted = [];
        foreach ((array) ($body['deletes'] ?? []) as $id) {
            if (!is_scalar($id)) {
                continue;
            }
            $memoId = (int) $id;
            if (!$this->ownsMemo($osmId, $memoId)) {
                continue;
            }
            if ($this->db->softDeleteMemo($memoId)) {
                $deleted[] = $memoId;
            }
        }

        return [200, ['created' => $created, 'updated' => $updated, 'deleted' => $deleted]];
    }

    /**
     * creates（新規想定）/ updates を反映する。
     * 戻り: [反映結果配列, エラー応答|null]
     */
    private function applyMemoItems(int $osmId, array $items, bool $isCreate): array
    {
        $results = [];
        foreach ($items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $bookKey = $item['book_key'] ?? null;
            $osmid = $item['osmid'] ?? null;
            if (!is_string($bookKey) || !HttpUtil::isValidBookKey($bookKey)) {
                return [[], [400, ['error' => ($isCreate ? 'creates' : 'updates') . ' の book_key が不正です']]];
            }
            if (!is_string($osmid) || $osmid === '') {
                return [[], [400, ['error' => ($isCreate ? 'creates' : 'updates') . ' の osmid は必須です']]];
            }
            $book = $this->db->getBook($osmId, $bookKey);
            if ($book === null) {
                return [[], [404, ['error' => "冊子が見つかりません: {$bookKey}"]]];
            }
            if ($book['deleted_at'] !== null) {
                continue;
            }
            // updates の id が他者のメモを指している場合は拒否する
            if (!$isCreate && array_key_exists('id', $item) && is_scalar($item['id'])) {
                if (!$this->ownsMemo($osmId, (int) $item['id'])) {
                    return [[], [400, ['error' => 'updates の id が自分のメモではありません']]];
                }
            }
            $memo = $this->db->upsertMemo((int) $book['id'], $osmid, $this->memoFields($item));
            $results[] = ['osmid' => $osmid, 'book_key' => $bookKey, 'id' => (int) $memo['id']];
        }
        return [$results, null];
    }

    /** リクエスト 1 件分の fields を upsertMemo 形式に整える（tags は JSON 化） */
    private function memoFields(array $item): array
    {
        $fields = [];
        foreach (['name', 'memo'] as $key) {
            if (isset($item[$key]) && is_scalar($item[$key])) {
                $fields[$key] = (string) $item[$key];
            }
        }
        if (array_key_exists('rating', $item) && (is_int($item['rating']) || (is_string($item['rating']) && ctype_digit($item['rating'])))) {
            $fields['rating'] = (int) $item['rating'];
        } elseif (array_key_exists('rating', $item) && $item['rating'] === null) {
            $fields['rating'] = null;
        }
        if (array_key_exists('tags', $item)) {
            $fields['tags_json'] = is_array($item['tags']) ? json_encode($item['tags'], JSON_UNESCAPED_UNICODE) : null;
        }
        foreach (['latitude', 'longitude'] as $key) {
            if (array_key_exists($key, $item) && is_numeric($item[$key])) {
                $fields[$key] = (float) $item[$key];
            }
        }
        return $fields;
    }

    /** メモが所有者的に確認できるか（自分の冊子に属するか） */
    private function ownsMemo(int $osmId, int $memoId): bool
    {
        $stmt = $this->db->pdo()->prepare(
            'SELECT 1 FROM memos m JOIN books b ON b.id = m.book_id WHERE m.id = ? AND b.owner_osm_id = ?'
        );
        $stmt->execute([$memoId, $osmId]);
        return $stmt->fetch() !== false;
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new SyncApi($db);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'POST';
    try {
        if ($method !== 'POST') {
            $status = 405;
            $payload = ['error' => 'POST で呼び出してください'];
        } else {
            [$status, $payload] = $api->sync(HttpUtil::bearerToken(), HttpUtil::jsonBody());
        }
    } catch (Throwable $e) {
        $status = 500;
        $payload = ['error' => 'サーバーエラーが発生しました'];
    }
    HttpUtil::sendJson($payload, $status);
}
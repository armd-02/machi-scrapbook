<?php
/**
 * (#82) 公開マップ OGP 画像 API（ピース1/2: サーバー側）
 *
 * 公開スクラップマップのリンク時に OGP として出す画像をサーバー側で生成する。
 * OGP 差し替え自体は Cloudflare Worker（ピース2/2）が担当し、この API は
 * 「説明文（info）」と「画像本体（image）」を返す。
 *
 * GET ?action=info&userid=<OSMユーザーID>&book_key=<bookKey>
 *   公開冊子の情報: { book_name, owner_display_name, description, memo_count, image_url }
 *   （非公開・削除済み冊子は 404。userid のみはユーザー全体、両方なしはサイト全体）
 * GET ?action=image&userid=<OSMユーザーID>&book_key=<bookKey>
 *   1200x630 の PNG 画像。施設写真（photoSources と同じ優先順位）がなければ
 *   OSM ラスタタイルの地図＋施設ピン＋帰属表示にフォールバックする。
 *
 * キャッシュ: 生成画像をサーバー側（private/ogp-cache）に保持し、冊子の
 * updated_at が変わったら再生成する。Cache-Control と ETag を付与する。
 * 写真取得・タイル取得は HTTP クライアントを注入できる（テスト用）。
 */

require_once __DIR__ . '/../lib/ScrapbookDb.php';
require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/OgpImage.php';
require_once __DIR__ . '/../lib/OgpPhoto.php';

class OgpApi
{
    /** 画像のキャッシュ世代（描画方式を変えたら上げる） */
    private const CACHE_VERSION = 'v1';
    private const CACHE_CONTROL = 'public, max-age=3600';

    private ScrapbookDb $db;
    /** @var callable */
    private $httpGet;
    private OgpPhoto $photo;
    private string $cacheDir;

    public function __construct(ScrapbookDb $db, ?callable $httpGet = null, ?string $cacheDir = null)
    {
        $this->db = $db;
        $this->httpGet = $httpGet ?? [OgpPhoto::class, 'curlGet'];
        $this->photo = new OgpPhoto($this->httpGet);
        $this->cacheDir = $cacheDir ?? (getenv('OGP_CACHE_DIR') ?: (__DIR__ . '/../private/ogp-cache'));
    }

    /**
     * OGP 説明文を返す。[HTTPステータス, レスポンス配列]。
     * - userid & book_key: 公開冊子の情報
     * - userid のみ:       ユーザー全体（公開冊子数）
     * - 両方なし:          サイト全体（公開冊子数）
     */
    public function info(?string $userid, ?string $bookKey): array
    {
        $userid = trim((string) $userid);
        $bookKey = trim((string) $bookKey);

        if ($userid === '') {
            $books = $this->db->listBooks(null, true);
            return [200, [
                'book_count' => count($books),
                'image_url' => $this->imageUrl(null, null),
            ]];
        }

        $user = HttpUtil::resolveUser($this->db, $userid);
        if ($user === null) {
            return [404, ['error' => '利用者が見つかりません']];
        }

        if ($bookKey !== '') {
            $book = $this->db->getBook((int) $user['osm_id'], $bookKey);
            if ($book === null || (int) $book['is_public'] !== 1 || $book['deleted_at'] !== null) {
                return [404, ['error' => '公開冊子が見つかりません']];
            }
            $memos = $this->db->listMemosByBook((int) $book['id']);
            return [200, [
                'book_name' => (string) $book['name'],
                'owner_display_name' => (string) $user['display_name'],
                'description' => (string) $book['description'],
                'memo_count' => count($memos),
                'image_url' => $this->imageUrl((string) $user['osm_id'], $bookKey),
            ]];
        }

        $books = $this->db->listBooks((int) $user['osm_id'], true);
        return [200, [
            'owner_display_name' => (string) $user['display_name'],
            'book_count' => count($books),
            'image_url' => $this->imageUrl((string) $user['osm_id'], null),
        ]];
    }

    /**
     * OGP 画像（PNG バイト列）を返す。
     * 成功時: [200, ['content_type', 'body', 'cache_control', 'etag']]
     * 失敗時: [4xx/5xx, ['error' => '...']]
     */
    public function image(?string $userid, ?string $bookKey): array
    {
        if (!OgpImage::available()) {
            return [503, ['error' => '画像の生成には GD 拡張が必要です']];
        }
        $userid = trim((string) $userid);
        $bookKey = trim((string) $bookKey);

        // 対象を解決してキャッシュキーと描画材料を作る
        $book = null;
        $ownerDisplayName = null;
        $memos = [];
        $scope = null;
        $points = null; // 全体 scope のときだけ事前収集した施設座標を使う

        if ($userid !== '') {
            $user = HttpUtil::resolveUser($this->db, $userid);
            if ($user === null) {
                return [404, ['error' => '利用者が見つかりません']];
            }
            if ($bookKey !== '') {
                $book = $this->db->getBook((int) $user['osm_id'], $bookKey);
                if ($book === null || (int) $book['is_public'] !== 1 || $book['deleted_at'] !== null) {
                    return [404, ['error' => '公開冊子が見つかりません']];
                }
                $ownerDisplayName = (string) $user['display_name'];
                $memos = $this->db->listMemosByBook((int) $book['id']);
                $scope = 'book|' . $user['osm_id'] . '|' . $bookKey . '|' . $book['updated_at'];
            } else {
                $books = $this->db->listBooks((int) $user['osm_id'], true);
                if ($books === []) {
                    return [404, ['error' => '公開冊子が見つかりません']];
                }
                // 最新（updated_at 降順の先頭）の冊子で画像を作る
                $book = $books[0];
                $ownerDisplayName = (string) $user['display_name'];
                $memos = $this->db->listMemosByBook((int) $book['id']);
                $scope = 'user|' . $user['osm_id'] . '|' . $book['book_key'] . '|' . $book['updated_at'];
            }
        } else {
            // サイト全体: 全公開冊子の施設PINを集めた地図（なければ日本中の空地図）
            $books = $this->db->listBooks(null, true);
            $newest = '';
            $points = [];
            foreach ($books as $row) {
                $newest = max($newest, (string) $row['updated_at']);
                foreach ($this->db->listMemosByBook((int) $row['id']) as $memo) {
                    if (count($points) >= 500) {
                        break 2;
                    }
                    if ($memo['latitude'] !== null && $memo['longitude'] !== null) {
                        $points[] = [(float) $memo['latitude'], (float) $memo['longitude']];
                    }
                }
            }
            $scope = 'overall|' . count($books) . '|' . $newest;
        }

        $cacheKey = self::CACHE_VERSION . '|' . $scope;
        $cached = $this->readCache($cacheKey);
        if ($cached !== null) {
            return [200, [
                'content_type' => 'image/png',
                'body' => $cached,
                'cache_control' => self::CACHE_CONTROL,
                'etag' => '"' . sha1($cacheKey) . '"',
                'cached' => true,
            ]];
        }

        // 1) 施設写真を優先する（photoSources と同じ優先順）
        $canvas = null;
        foreach ($memos as $memo) {
            $tags = [];
            if (!empty($memo['tags_json']) && is_string($memo['tags_json'])) {
                $decoded = json_decode($memo['tags_json'], true);
                $tags = is_array($decoded) ? $decoded : [];
            }
            $url = $this->photo->urlForTags($tags);
            if ($url === null) {
                continue;
            }
            $bytes = ($this->httpGet)($url);
            $canvas = OgpImage::coverResize(is_string($bytes) ? $bytes : null);
            if ($canvas !== null) {
                break;
            }
        }

        // 2) 写真がなければ地図＋施設ピンにフォールバック
        if ($canvas === null) {
            if ($points === null) {
                $points = [];
                foreach ($memos as $memo) {
                    if ($memo['latitude'] !== null && $memo['longitude'] !== null) {
                        $points[] = [(float) $memo['latitude'], (float) $memo['longitude']];
                    }
                }
            }
            $canvas = OgpImage::fromMap($points, function (string $tileUrl): ?string {
                $bytes = ($this->httpGet)($tileUrl);
                return is_string($bytes) ? $bytes : null;
            });
        }

        // 3) 冊子名・作者名（日本語フォントがある場合のみ描画）
        if ($book !== null) {
            OgpImage::drawCaption($canvas, (string) $book['name'], (string) ($ownerDisplayName ?? ''));
        }

        $body = OgpImage::encodePng($canvas);
        $this->writeCache($cacheKey, $body);
        return [200, [
            'content_type' => 'image/png',
            'body' => $body,
            'cache_control' => self::CACHE_CONTROL,
            'etag' => '"' . sha1($cacheKey) . '"',
            'cached' => false,
        ]];
    }

    /** 画像エンドポイントの相対 URL を作る（Worker 側で絶対 URL にする） */
    private function imageUrl(?string $userId, ?string $bookKey): string
    {
        $query = ['action' => 'image'];
        if ($userId !== null && $userId !== '') {
            $query['userid'] = $userId;
        }
        if ($bookKey !== null && $bookKey !== '') {
            $query['book_key'] = $bookKey;
        }
        return '/api/ogp.php?' . http_build_query($query);
    }

    /** サーバー側キャッシュを読む（見つからなければ null） */
    private function readCache(string $cacheKey): ?string
    {
        $path = $this->cachePath($cacheKey);
        if ($path === null || !is_file($path)) {
            return null;
        }
        $bytes = file_get_contents($path, false, null, 0, 8 * 1024 * 1024);
        return is_string($bytes) && $bytes !== '' ? $bytes : null;
    }

    /** サーバー側キャッシュに書き込む（失敗しても画像返却は続行する） */
    private function writeCache(string $cacheKey, string $body): void
    {
        $path = $this->cachePath($cacheKey);
        if ($path === null) {
            return;
        }
        if (!is_dir($this->cacheDir) && !@mkdir($this->cacheDir, 0775, true) && !is_dir($this->cacheDir)) {
            return;
        }
        $tmp = $path . '.' . getmypid() . '.tmp';
        if (@file_put_contents($tmp, $body) !== false) {
            @rename($tmp, $path);
        } else {
            @unlink($tmp);
        }
    }

    private function cachePath(string $cacheKey): ?string
    {
        try {
            return rtrim($this->cacheDir, '/') . '/' . sha1($cacheKey) . '.png';
        } catch (Throwable $e) {
            return null;
        }
    }
}

if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $api = new OgpApi($db);
    $action = (string) ($_GET['action'] ?? 'info');
    $userid = isset($_GET['userid']) ? (string) $_GET['userid'] : null;
    $bookKey = isset($_GET['book_key']) ? (string) $_GET['book_key'] : null;

    if ($action === 'image') {
        [$status, $result] = $api->image($userid, $bookKey);
        if ($status !== 200) {
            HttpUtil::sendJson(['error' => $result['error'] ?? '画像を生成できません'], $status);
            exit;
        }
        http_response_code(200);
        header('Content-Type: ' . $result['content_type']);
        header('Cache-Control: ' . $result['cache_control']);
        header('ETag: ' . $result['etag']);
        header('Content-Length: ' . strlen($result['body']));
        echo $result['body'];
        exit;
    }

    [$status, $payload] = $api->info($userid, $bookKey);
    HttpUtil::sendJson($payload, $status);
}
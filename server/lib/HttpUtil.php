<?php
/**
 * JSON API の共通処理（CORS・Bearer 取得・JSON 入出力・設定読込・OSM HTTP 呼び出し）。
 *
 * 各 API エンドポイント（server/api/*.php）から利用する。
 * mcp.php の Authorization ヘッダ取得方式（HTTP_AUTHORIZATION /
 * REDIRECT_HTTP_AUTHORIZATION / apache_request_headers / getallheaders）を
 * ここに切り出してある（mcp.php 自体は変更しない）。
 */

declare(strict_types=1);

require_once __DIR__ . '/ScrapbookDb.php';

class HttpUtil
{
    public const BOOK_THEMES = ['natural', 'sakura', 'green', 'sky', 'kraft', 'mono'];
    public const CORS_ORIGIN = 'https://machi-scrapbook.openacrossbase.net';

    /** Authorization: Bearer <token> からトークンを取り出す。無ければ null */
    public static function bearerToken(): ?string
    {
        $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
        if ($auth === '' && function_exists('apache_request_headers')) {
            $headers = apache_request_headers();
            $auth = $headers['Authorization'] ?? $headers['authorization'] ?? '';
        }
        if ($auth === '' && function_exists('getallheaders')) {
            $headers = getallheaders();
            $auth = $headers['Authorization'] ?? $headers['authorization'] ?? '';
        }
        if ($auth !== '' && stripos($auth, 'Bearer ') === 0) {
            $token = trim(substr($auth, 7));
            return $token === '' ? null : $token;
        }
        return null;
    }

    /** CORS ヘッダを送る。OPTIONS は 204 で即応答して終了する */
    public static function sendCors(): void
    {
        header('Access-Control-Allow-Origin: ' . self::CORS_ORIGIN);
        header('Access-Control-Allow-Headers: Content-Type, Authorization');
        header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
        if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
            http_response_code(204);
            exit;
        }
    }

    /** JSON レスポンスを送る */
    public static function sendJson(array $payload, int $status = 200): void
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /** リクエストボディを JSON デコードする。配列でなければ [] */
    public static function jsonBody(): array
    {
        $raw = (string) file_get_contents('php://input');
        if (trim($raw) === '') {
            return [];
        }
        $data = json_decode($raw, true);
        return is_array($data) ? $data : [];
    }

    /**
     * サーバー設定（server/private/config.php）を読む。
     * config.php が無い／配列でなければ null（認証エンドポイントは 500 を返す）。
     */
    public static function loadConfig(?string $path = null): ?array
    {
        $path = $path ?? __DIR__ . '/../private/config.php';
        if (!is_file($path)) {
            return null;
        }
        $config = require $path;
        return is_array($config) ? $config : null;
    }

    /**
     * user クエリ（表示名または osm_id）からユーザー行を引く。無ければ null。
     * 英数のみの場合は osm_id、それ以外は大文字小文字を区別しない表示名で検索する。
     */
    public static function resolveUser(ScrapbookDb $db, string $user): ?array
    {
        $user = trim($user);
        if ($user === '') {
            return null;
        }
        if (ctype_digit($user)) {
            $stmt = $db->pdo()->prepare('SELECT * FROM users WHERE osm_id = ?');
            $stmt->execute([(int) $user]);
            $row = $stmt->fetch();
            return $row === false ? null : $row;
        }
        return $db->findUserByDisplayName($user);
    }

    /** 冊子行を API 公開形にする */
    public static function bookView(array $row): array
    {
        return [
            'book_key' => $row['book_key'],
            'name' => $row['name'],
            'description' => $row['description'],
            'theme' => $row['theme'] ?? 'natural',
            'is_public' => (int) $row['is_public'],
            'memo_count' => isset($row['memo_count']) ? (int) $row['memo_count'] : null,
            'owner_display_name' => $row['owner_display_name'] ?? null,
            'updated_at' => $row['updated_at'],
            // 評価（listBooks が算出して含む行でのみ値が入る。評価0件は avg=null・count=0）
            'rating_avg' => isset($row['rating_avg']) && $row['rating_avg'] !== null ? (float) $row['rating_avg'] : null,
            'rating_count' => isset($row['rating_count']) ? (int) $row['rating_count'] : null,
            'my_rating' => isset($row['my_rating']) && $row['my_rating'] !== null ? (int) $row['my_rating'] : null,
        ];
    }

    /* ------------------------------------------------------------------ */
    /* 評価者識別（rater_key）                                             */
    /* ------------------------------------------------------------------ */

    /**
     * 評価者の識別子のハッシュを返す（DB にはこのハッシュのみ保存し、
     * 生トークン・ユーザーIDは保存しない）。用途別の接頭辞でログイン中
     * ユーザーと匿名トークンの名前空間を分ける。
     */
    public static function raterKey(?int $osmId, ?string $anonToken): string
    {
        if ($osmId !== null) {
            return hash('sha256', 'machi-scrapbook-rating:user:' . $osmId);
        }
        return hash('sha256', 'machi-scrapbook-rating:anon:' . $anonToken);
    }

    /** 匿名評価トークンの妥当性（クライアントが localStorage に保持する UUID 等。8〜128文字の英数と -_） */
    public static function isValidRaterToken(string $token): bool
    {
        return (bool) preg_match('/^[A-Za-z0-9_-]{8,128}$/', $token);
    }

    /** 手動追加施設の osmid 形式か（'local/<UUID>'。OSM ID は持たないことを local 接頭辞で示す） */
    public static function isLocalOsmid(?string $osmid): bool
    {
        return is_string($osmid) && str_starts_with($osmid, 'local/') && strlen($osmid) > strlen('local/');
    }

    /** メモ行を API 公開形にする（tags は JSON 文字列でなくオブジェクトで返す） */
    public static function memoView(array $row): array
    {
        $tags = null;
        if (is_string($row['tags_json'] ?? null) && $row['tags_json'] !== '') {
            $decoded = json_decode($row['tags_json'], true);
            $tags = is_array($decoded) ? $decoded : null;
        }
        return [
            'id' => (int) $row['id'],
            'osmid' => (string) $row['osmid'],
            // 手動追加施設（guild で OSM ID が確定していないメモ）かどうか。
            // 公開マップ側は osmid の 'local/' 接頭辞だけでも判別できるが、
            // 扱いやすく明示フラグとして含める
            'is_local' => self::isLocalOsmid((string) $row['osmid']),
            'name' => (string) $row['name'],
            'memo' => (string) $row['memo'],
            'rating' => $row['rating'] === null ? null : (int) $row['rating'],
            'tags' => $tags,
            'latitude' => $row['latitude'] === null ? null : (float) $row['latitude'],
            'longitude' => $row['longitude'] === null ? null : (float) $row['longitude'],
            'book_key' => $row['book_key'] ?? null,
            'book_name' => $row['book_name'] ?? null,
            'created_at' => $row['created_at'],
            'updated_at' => $row['updated_at'],
        ];
    }

    /** book_key の妥当性（英数と -_ のみ・64文字以内） */
    public static function isValidBookKey(string $key): bool
    {
        return (bool) preg_match('/^[A-Za-z0-9_-]{1,64}$/', $key);
    }

    /* ------------------------------------------------------------------ */
    /* OSM 呼び出し（実装はスモークテストでモックできるよう分離してある）      */
    /* ------------------------------------------------------------------ */

    /**
     * OSM OAuth2 認可コードをアクセストークンに交換する。
     * 成否は例外と null で表す。
     */
    public static function osmExchangeToken(array $config, string $code, string $codeVerifier, string $redirectUri): ?string
    {
        // 公開クライアント（PKCE のみ）運用のため client_secret は任意。
        // 設定されている場合だけ送る（機密クライアント登録にも対応）。
        $params = [
            'grant_type' => 'authorization_code',
            'client_id' => (string) ($config['osm_client_id'] ?? ''),
            'code' => $code,
            'code_verifier' => $codeVerifier,
            'redirect_uri' => $redirectUri,
        ];
        $secret = (string) ($config['osm_client_secret'] ?? '');
        if ($secret !== '') {
            $params['client_secret'] = $secret;
        }
        $fields = http_build_query($params);
        $ctx = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/x-www-form-urlencoded\r\n",
            'content' => $fields,
            'ignore_errors' => true,
            'timeout' => 15,
        ]]);
        $body = @file_get_contents('https://www.openstreetmap.org/oauth2/token', false, $ctx);
        if ($body === false) {
            return null;
        }
        $data = json_decode((string) $body, true);
        $token = $data['access_token'] ?? null;
        return is_string($token) && $token !== '' ? $token : null;
    }

    /**
     * OSM アクセストークンで user/details.json を GET し、
     * [osm_id, display_name] を返す。失敗時は null。
     */
    public static function osmUserDetails(string $accessToken): ?array
    {
        $ctx = stream_context_create(['http' => [
            'method' => 'GET',
            'header' => "Authorization: Bearer {$accessToken}\r\n",
            'ignore_errors' => true,
            'timeout' => 15,
        ]]);
        $body = @file_get_contents('https://api.openstreetmap.org/api/0.6/user/details.json', false, $ctx);
        if ($body === false) {
            return null;
        }
        $data = json_decode((string) $body, true);
        $id = $data['user']['id'] ?? null;
        $name = $data['user']['display_name'] ?? null;
        if (!is_scalar($id) || !is_string($name)) {
            return null;
        }
        return [(int) $id, $name];
    }
}
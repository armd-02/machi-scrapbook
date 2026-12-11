<?php
/**
 * MCP OAuth 認可サーバー（oauth.php）。
 *
 * AI クライアント（Claude / ChatGPT / Cursor 等）の MCP 書き込み用に、
 * 既存の「OSM ログイン → 自前 Bearer トークン発行」（api/auth.php）を
 * 再利用する認可フローを提供する。
 *
 * - GET  ?action=authorize : クライアントの認可リクエストを受けて
 *   OSM の認可URL へ 302 リダイレクトする。
 * - GET  ?action=callback  : OSM からのコールバック。OSM トークン交換 →
 *   ユーザー upsert → 認可コード発行 → クライアントの redirect_uri へ 302。
 * - POST ?action=register  : RFC 7591 動的クライアント登録。
 * - POST ?action=token     : 認可コード → 自前 Bearer トークン（PKCE S256 検証）。
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。リダイレクト応答は
 * 配列に 'redirect_url' を含める（実行ブロックが Location ヘッダで送出する）。
 * 外部 HTTP 呼び出し（OSM トークン交換・ユーザー詳細取得）は callback の
 * 呼び出し側からコールバック注入できる（スモークテストでモックするため）。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';

class OAuthApi
{
    /** 契約で固定された issuer / callback の絶対URL（OSM アプリ側に登録する値） */
    public const ISSUER = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server';
    public const OSM_CALLBACK_URL = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/oauth.php?action=callback';
    public const OSM_AUTHORIZE_URL = 'https://www.openstreetmap.org/oauth2/authorize';
    public const OSM_SCOPE = 'read_prefs';

    /** 認可コードと OSM 認可待ちの有効期限（秒） */
    public const CODE_TTL_SECONDS = 600;
    public const TOKEN_TTL_SECONDS = 2592000;

    public function __construct(private ScrapbookDb $db)
    {
    }

    /* ------------------------------------------------------------------ */
    /* POST ?action=register（RFC 7591 動的クライアント登録）               */
    /* ------------------------------------------------------------------ */

    /**
     * @param array $body { redirect_uris: string[], client_name?: string }
     * @return array{0:int,1:array} 201 {client_id, redirect_uris, token_endpoint_auth_method}
     */
    public function register(array $body): array
    {
        $redirectUris = $body['redirect_uris'] ?? null;
        if (!is_array($redirectUris) || $redirectUris === []) {
            return [400, ['error' => 'invalid_client_metadata', 'error_description' => 'redirect_uris は必須です']];
        }
        foreach ($redirectUris as $uri) {
            if (!is_string($uri) || !self::isValidRedirectUri($uri)) {
                return [400, [
                    'error' => 'invalid_redirect_uri',
                    'error_description' => 'redirect_uris は https または http://localhost / http://127.0.0.1 のみ許可です',
                ]];
            }
        }
        $clientId = bin2hex(random_bytes(16));
        $this->db->createOAuthClient($clientId, $redirectUris, (string) ($body['client_name'] ?? ''));
        return [201, [
            'client_id' => $clientId,
            'redirect_uris' => array_values($redirectUris),
            'token_endpoint_auth_method' => 'none',
        ]];
    }

    /* ------------------------------------------------------------------ */
    /* GET  ?action=authorize                                              */
    /* ------------------------------------------------------------------ */

    /**
     * クライアントの認可リクエストを検証し、OSM の認可URL への 302 を返す。
     *
     * @param array $query  クライアントからのクエリ（response_type / client_id /
     *                      redirect_uri / code_challenge / code_challenge_method / state）
     * @param array $config サーバー設定（osm_client_id）
     * @return array{0:int,1:array} 成功時 [302, ['redirect_url' => ...]]、
     *         検証失敗時はリダイレクトせず [400, {error, error_description}]
     */
    public function authorize(array $query, array $config): array
    {
        $osmClientId = (string) ($config['osm_client_id'] ?? '');
        if ($osmClientId === '') {
            return [500, ['error' => 'server_error', 'error_description' => 'サーバー設定が未完了です']];
        }
        $responseType = (string) ($query['response_type'] ?? '');
        $clientId = (string) ($query['client_id'] ?? '');
        $redirectUri = (string) ($query['redirect_uri'] ?? '');
        $codeChallenge = (string) ($query['code_challenge'] ?? '');
        $challengeMethod = (string) ($query['code_challenge_method'] ?? '');
        $clientState = isset($query['state']) && is_string($query['state']) && $query['state'] !== ''
            ? $query['state']
            : null;

        if ($responseType !== 'code') {
            return [400, ['error' => 'unsupported_response_type', 'error_description' => 'response_type は code のみ対応です']];
        }
        $client = $this->db->getOAuthClient($clientId);
        if ($client === null) {
            return [400, ['error' => 'invalid_request', 'error_description' => 'client_id が登録されていません']];
        }
        if ($redirectUri === '' || !in_array($redirectUri, $client['redirect_uris'], true)) {
            // リダイレクト先が不正な場合は OSM へリダイレクトしない
            return [400, ['error' => 'invalid_request', 'error_description' => 'redirect_uri が登録と一致しません']];
        }
        if ($codeChallenge === '' || $challengeMethod !== 'S256') {
            return [400, ['error' => 'invalid_request', 'error_description' => 'code_challenge と code_challenge_method=S256 は必須です']];
        }

        // OSM 側への PKCE はサーバー側で生成する
        $osmState = bin2hex(random_bytes(16));
        $osmVerifier = bin2hex(random_bytes(32));
        $this->db->purgeExpiredOAuthPending(self::CODE_TTL_SECONDS);
        $this->db->createOAuthPending($osmState, $clientId, $redirectUri, $codeChallenge, $clientState, $osmVerifier);

        $osmUrl = self::OSM_AUTHORIZE_URL . '?' . http_build_query([
            'client_id' => $osmClientId,
            'response_type' => 'code',
            'redirect_uri' => self::OSM_CALLBACK_URL,
            'scope' => self::OSM_SCOPE,
            'state' => $osmState,
            'code_challenge' => self::s256($osmVerifier),
            'code_challenge_method' => 'S256',
        ]);
        return [302, ['redirect_url' => $osmUrl]];
    }

    /* ------------------------------------------------------------------ */
    /* GET  ?action=callback（OSM からのコールバック）                      */
    /* ------------------------------------------------------------------ */

    /**
     * @param array $query OSM からのクエリ（code / state）
     * @param callable(string,string,string):?string $exchangeToken
     *        (code, code_verifier, redirect_uri) => OSM アクセストークン（失敗時 null）
     * @param callable(string):?array $fetchUserDetails
     *        (accessToken) => [osm_id, display_name]（失敗時 null）
     * @return array{0:int,1:array} 成功時 [302, ['redirect_url' => ...]]
     */
    public function callback(array $query, callable $exchangeToken, callable $fetchUserDetails): array
    {
        $osmCode = isset($query['code']) && is_string($query['code']) ? $query['code'] : '';
        $state = isset($query['state']) && is_string($query['state']) ? $query['state'] : '';
        if ($osmCode === '' || $state === '') {
            return [400, ['error' => 'invalid_request', 'error_description' => 'code と state は必須です']];
        }
        $pending = $this->db->getOAuthPending($state);
        if ($pending === null) {
            return [400, ['error' => 'invalid_request', 'error_description' => 'state が見つからないか期限切れです']];
        }

        $accessToken = $exchangeToken($osmCode, (string) $pending['osm_code_verifier'], self::OSM_CALLBACK_URL);
        if ($accessToken === null) {
            return [500, ['error' => 'server_error', 'error_description' => 'OSMとのトークン交換に失敗しました']];
        }
        $details = $fetchUserDetails($accessToken);
        if ($details === null) {
            return [500, ['error' => 'server_error', 'error_description' => 'OSMユーザー情報の取得に失敗しました']];
        }
        [$osmId, $displayName] = $details;
        $user = $this->db->upsertUser((int) $osmId, (string) $displayName);

        $code = bin2hex(random_bytes(24));
        $this->db->createOAuthCode(
            $code,
            (string) $pending['client_id'],
            (string) $pending['redirect_uri'],
            (string) $pending['code_challenge'],
            (int) $user['osm_id'],
            self::CODE_TTL_SECONDS
        );
        $this->db->deleteOAuthPending($state);

        $params = ['code' => $code];
        if ($pending['client_state'] !== null && $pending['client_state'] !== '') {
            $params['state'] = $pending['client_state'];
        }
        $redirectUrl = (string) $pending['redirect_uri'];
        $separator = strpos($redirectUrl, '?') === false ? '?' : '&';
        return [302, ['redirect_url' => $redirectUrl . $separator . http_build_query($params)]];
    }

    /* ------------------------------------------------------------------ */
    /* POST ?action=token                                                  */
    /* ------------------------------------------------------------------ */

    /**
     * 認可コードを自前 Bearer トークンに交換する（PKCE S256 検証付き）。
     * コードは1回限り（使用後削除）。期限切れ・不一致は invalid_grant。
     *
     * @param array $body { grant_type, code, redirect_uri, client_id, code_verifier }
     * @return array{0:int,1:array} 成功時 200 {access_token, token_type, expires_in}
     */
    public function token(array $body): array
    {
        if (($body['grant_type'] ?? '') !== 'authorization_code') {
            return [400, ['error' => 'unsupported_grant_type', 'error_description' => 'grant_type は authorization_code のみ対応です']];
        }
        $code = (string) ($body['code'] ?? '');
        $redirectUri = (string) ($body['redirect_uri'] ?? '');
        $clientId = (string) ($body['client_id'] ?? '');
        $verifier = (string) ($body['code_verifier'] ?? '');
        if ($code === '' || $clientId === '' || $verifier === '') {
            return [400, ['error' => 'invalid_grant', 'error_description' => 'code / client_id / code_verifier は必須です']];
        }
        if (!preg_match('/^[A-Za-z0-9._~\-]{43,128}$/', $verifier)) {
            return [400, ['error' => 'invalid_grant', 'error_description' => 'code_verifier が不正です']];
        }

        $this->db->purgeExpiredOAuthCodes();
        $row = $this->db->getOAuthCode($code);
        if ($row === null
            || $row['client_id'] !== $clientId
            || $row['redirect_uri'] !== $redirectUri
            || (string) $row['expires_at'] <= ScrapbookDb::now()
        ) {
            return [400, ['error' => 'invalid_grant', 'error_description' => '認可コードが無効です']];
        }
        if (self::s256($verifier) !== (string) $row['code_challenge']) {
            return [400, ['error' => 'invalid_grant', 'error_description' => 'code_verifier が一致しません']];
        }
        $this->db->deleteOAuthCode($code); // コードは1回限り

        $token = $this->db->createAuthToken((int) $row['osm_id'], self::TOKEN_TTL_SECONDS);
        return [200, [
            'access_token' => $token,
            'token_type' => 'Bearer',
            'expires_in' => self::TOKEN_TTL_SECONDS,
        ]];
    }

    /* ------------------------------------------------------------------ */
    /* 共通ユーティリティ                                                   */
    /* ------------------------------------------------------------------ */

    /** PKCE S256: base64url(sha256(verifier))（RFC 7636） */
    public static function s256(string $verifier): string
    {
        return rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
    }

    /** クライアント登録可能な redirect_uri か（https または localhost / 127.0.0.1 の http） */
    public static function isValidRedirectUri(string $uri): bool
    {
        $parts = parse_url($uri);
        if ($parts === false || !isset($parts['scheme'], $parts['host']) || $parts['host'] === '') {
            return false;
        }
        $scheme = strtolower($parts['scheme']);
        if ($scheme === 'https') {
            return true;
        }
        return $scheme === 'http'
            && in_array(strtolower($parts['host']), ['localhost', '127.0.0.1'], true);
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $action = (string) ($_GET['action'] ?? '');
    try {
        $api = new OAuthApi($db);
        if ($method === 'GET' && ($action === 'authorize' || $action === 'callback')) {
            if ($action === 'authorize') {
                [$status, $payload] = $api->authorize($_GET, HttpUtil::loadConfig() ?? []);
            } else {
                $config = HttpUtil::loadConfig() ?? [];
                [$status, $payload] = $api->callback(
                    $_GET,
                    fn (string $code, string $verifier, string $redirectUri) => HttpUtil::osmExchangeToken($config, $code, $verifier, $redirectUri),
                    fn (string $accessToken) => HttpUtil::osmUserDetails($accessToken)
                );
            }
        } elseif ($method === 'POST' && ($action === 'register' || $action === 'token')) {
            $body = HttpUtil::jsonBody();
            if ($body === [] && $_POST !== []) {
                $body = $_POST; // トークンエンドポイントはフォームエンコーディングも許容
            }
            [$status, $payload] = $action === 'register' ? $api->register($body) : $api->token($body);
        } else {
            [$status, $payload] = [405, ['error' => 'GET/POST の正しい action で呼び出してください']];
        }
    } catch (Throwable $e) {
        [$status, $payload] = [500, ['error' => 'server_error', 'error_description' => 'サーバーエラーが発生しました']];
    }
    if (isset($payload['redirect_url'])) {
        header('Location: ' . $payload['redirect_url'], true, $status);
        exit;
    }
    HttpUtil::sendJson($payload, $status);
}
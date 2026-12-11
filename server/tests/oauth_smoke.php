<?php
/**
 * MCP OAuth 認可サーバー（api/oauth.php）のスモークテスト。
 *
 * 一時 DB＋モック HTTP（OSM 呼び出しの差し替え）で自己完結する。
 * register → authorize（リダイレクト先検証）→ callback（OSM呼び出しモック）→
 * token（PKCE検証・再利用不可・期限切れ）を検証する。
 *
 * 実行: php -n server/tests/oauth_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

define('SCRAPBOOK_API_SMOKE', true); // api/oauth.php の実 HTTP 実行ブロックをスキップさせる

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/ScrapbookDb.php';
require $serverDir . '/lib/HttpUtil.php';
require $serverDir . '/api/oauth.php';

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook_oauth_smoke_');
if ($dbPath === false) {
    fwrite(STDERR, "一時ファイルを作成できませんでした\n");
    exit(1);
}

$failures = 0;
function check(string $name, bool $cond): void
{
    global $failures;
    if ($cond) {
        echo "PASS  $name\n";
    } else {
        $failures++;
        echo "FAIL  $name\n";
    }
}

/** リダイレクトURLのクエリをパースする */
function queryOf(string $url): array
{
    $q = parse_url($url, PHP_URL_QUERY);
    $out = [];
    parse_str((string) $q, $out);
    return $out;
}

try {
    $db = new ScrapbookDb($dbPath);
    $api = new OAuthApi($db);
    $config = ['osm_client_id' => 'test-osm-client', 'osm_client_secret' => ''];

    // クライアントの PKCE 用 verifier / challenge（テスト側で既知の値を持つ）
    $clientVerifier = str_repeat('v', 64); // RFC 7636 の形式（43〜128文字）を満たす
    $clientChallenge = OAuthApi::s256($clientVerifier);

    /* 1. register（RFC 7591 動的クライアント登録） ----------------------- */
    [$status, $payload] = $api->register([
        'redirect_uris' => ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:33418/callback'],
        'client_name' => 'Claude',
    ]);
    check('register: 201 で client_id/redirect_uris/token_endpoint_auth_method',
        $status === 201
        && preg_match('/^[0-9a-f]{32}$/', (string) ($payload['client_id'] ?? '')) === 1
        && ($payload['redirect_uris'] ?? null) === ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:33418/callback']
        && ($payload['token_endpoint_auth_method'] ?? null) === 'none');
    $clientId = (string) $payload['client_id'];
    $redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    check('register: DB に保存され取得できる',
        ($db->getOAuthClient($clientId)['client_name'] ?? null) === 'Claude');

    [$status, $payload] = $api->register(['client_name' => 'x']);
    check('register: redirect_uris 無しは 400', $status === 400 && isset($payload['error']));
    [$status, $payload] = $api->register(['redirect_uris' => ['http://evil.example.com/cb']]);
    check('register: localhost 以外の http は 400', $status === 400);
    [$status, $payload] = $api->register(['redirect_uris' => ['http://localhost:8080/cb']]);
    check('register: http://localhost は 201', $status === 201);

    /* 2. authorize（OSM へのリダイレクト検証） --------------------------- */
    [$status, $payload] = $api->authorize([
        'response_type' => 'code',
        'client_id' => $clientId,
        'redirect_uri' => $redirectUri,
        'code_challenge' => $clientChallenge,
        'code_challenge_method' => 'S256',
        'state' => 'client-state-1',
    ], $config);
    check('authorize: 正常時は 302 で redirect_url', $status === 302 && isset($payload['redirect_url']));
    $osmUrl = (string) ($payload['redirect_url'] ?? '');
    $q = queryOf($osmUrl);
    check('authorize: OSM 認可URL のパラメータ',
        strpos($osmUrl, OAuthApi::OSM_AUTHORIZE_URL . '?') === 0
        && ($q['client_id'] ?? null) === 'test-osm-client'
        && ($q['response_type'] ?? null) === 'code'
        && ($q['redirect_uri'] ?? null) === OAuthApi::OSM_CALLBACK_URL
        && ($q['scope'] ?? null) === 'read_prefs'
        && ($q['code_challenge_method'] ?? null) === 'S256'
        && preg_match('/^[A-Za-z0-9_-]{43}$/', (string) ($q['code_challenge'] ?? '')) === 1);
    check('authorize: OSM 側 code_challenge は pending の verifier の S256',
        OAuthApi::s256((string) $db->getOAuthPending((string) ($q['state'] ?? ''))['osm_code_verifier']) === ($q['code_challenge'] ?? null));
    check('authorize: pending に client の情報と client_state が保存される',
        (function () use ($db, $q, $clientId, $clientChallenge, $redirectUri) {
            $p = $db->getOAuthPending((string) ($q['state'] ?? ''));
            return $p !== null
                && $p['client_id'] === $clientId
                && $p['redirect_uri'] === $redirectUri
                && $p['code_challenge'] === $clientChallenge
                && $p['client_state'] === 'client-state-1';
        })());

    [$status, $payload] = $api->authorize([
        'response_type' => 'code', 'client_id' => 'no-such-client',
        'redirect_uri' => $redirectUri, 'code_challenge' => $clientChallenge, 'code_challenge_method' => 'S256',
    ], $config);
    check('authorize: 未登録 client_id は 400 OAuthエラー', $status === 400
        && isset($payload['error'], $payload['error_description']) && !isset($payload['redirect_url']));
    [$status, $payload] = $api->authorize([
        'response_type' => 'code', 'client_id' => $clientId, 'redirect_uri' => 'https://evil.example.com/cb',
        'code_challenge' => $clientChallenge, 'code_challenge_method' => 'S256',
    ], $config);
    check('authorize: 未登録 redirect_uri は 400 でリダイレクトしない', $status === 400 && !isset($payload['redirect_url']));
    [$status, $payload] = $api->authorize([
        'response_type' => 'token', 'client_id' => $clientId, 'redirect_uri' => $redirectUri,
        'code_challenge' => $clientChallenge, 'code_challenge_method' => 'S256',
    ], $config);
    check('authorize: response_type=token は 400', $status === 400);
    [$status, $payload] = $api->authorize([
        'response_type' => 'code', 'client_id' => $clientId, 'redirect_uri' => $redirectUri,
        'code_challenge_method' => 'S256',
    ], $config);
    check('authorize: code_challenge 無しは 400', $status === 400);
    [$status, $payload] = $api->authorize([
        'response_type' => 'code', 'client_id' => $clientId, 'redirect_uri' => $redirectUri,
        'code_challenge' => $clientChallenge, 'code_challenge_method' => 'plain',
    ], $config);
    check('authorize: method=plain は 400', $status === 400);
    [$status, $payload] = $api->authorize([
        'response_type' => 'code', 'client_id' => $clientId, 'redirect_uri' => $redirectUri,
        'code_challenge' => $clientChallenge, 'code_challenge_method' => 'S256',
    ], ['osm_client_id' => '']);
    check('authorize: OSM client_id 未設定は 500', $status === 500);

    /* 3. callback（OSM 呼び出しはモック注入） ---------------------------- */
    // 上の authorize で作られた pending を再利用する（E2E: authorize→callback→token）
    $exchangeCalls = [];
    $exchangeToken = function (string $code, string $verifier, string $cbUri) use (&$exchangeCalls): ?string {
        $exchangeCalls[] = [$code, $verifier, $cbUri];
        return $code === 'osm-good-code' ? 'mock-access-token' : null;
    };
    $fetchUserDetails = function (string $accessToken): ?array {
        return $accessToken === 'mock-access-token' ? [3003, 'OauthUser'] : null;
    };
    $state = (string) ($q['state'] ?? '');
    $pendingRow = $db->getOAuthPending($state); // callback 前に控える（成功後に削除されるため）

    [$status, $payload] = $api->callback(['code' => 'osm-good-code', 'state' => $state], $exchangeToken, $fetchUserDetails);
    check('callback: 正常時は 302 でクライアントの redirect_uri へ',
        $status === 302 && strpos((string) ($payload['redirect_url'] ?? ''), $redirectUri . '?') === 0);
    $cbQ = queryOf((string) ($payload['redirect_url'] ?? ''));
    check('callback: redirect に code と client_state が付く',
        preg_match('/^[0-9a-f]{48}$/', (string) ($cbQ['code'] ?? '')) === 1 && ($cbQ['state'] ?? null) === 'client-state-1');
    check('callback: OSM トークン交換は callback URL と pending の verifier で呼ばれる',
        $exchangeCalls[0][2] === OAuthApi::OSM_CALLBACK_URL
        && $exchangeCalls[0][0] === 'osm-good-code'
        && $exchangeCalls[0][1] === (string) ($pendingRow['osm_code_verifier'] ?? ''));
    check('callback: pending は削除される', $db->getOAuthPending($state) === null);
    check('callback: oauth_codes に有効期限内のコードが保存される',
        (function () use ($db, $cbQ, $clientId, $redirectUri, $clientChallenge) {
            $row = $db->getOAuthCode((string) ($cbQ['code'] ?? ''));
            return $row !== null
                && $row['client_id'] === $clientId
                && $row['redirect_uri'] === $redirectUri
                && $row['code_challenge'] === $clientChallenge
                && (int) $row['osm_id'] === 3003
                && (string) $row['expires_at'] > ScrapbookDb::now();
        })());
    check('callback: OSM ユーザーが upsert される', ($db->findUserByDisplayName('OauthUser')['osm_id'] ?? null) === 3003);

    [$status, $payload] = $api->callback(['code' => 'x', 'state' => 'no-such-state'], $exchangeToken, $fetchUserDetails);
    check('callback: 不明な state は 400', $status === 400 && isset($payload['error']));
    [$status, $payload] = $api->callback([], $exchangeToken, $fetchUserDetails);
    check('callback: code/state 無しは 400', $status === 400);
    [$status, $payload] = $api->callback(['code' => 'osm-bad-code', 'state' => $state], $exchangeToken, $fetchUserDetails);
    check('callback: 既に使った state（pending なし）は 400', $status === 400);

    // exchange 失敗の経路は新しい pending で検証する
    $db->createOAuthPending('state-fail', $clientId, $redirectUri, $clientChallenge, null, 'verifier-fail');
    [$status, $payload] = $api->callback(['code' => 'osm-bad-code', 'state' => 'state-fail'], $exchangeToken, $fetchUserDetails);
    check('callback: OSM 交換失敗は 500', $status === 500 && isset($payload['error_description']));
    check('callback: 失敗時も pending は残る（再試行可）', $db->getOAuthPending('state-fail') !== null);
    $db->deleteOAuthPending('state-fail');

    /* 4. token（PKCE検証・1回限り・期限切れ） ---------------------------- */
    $code = (string) ($cbQ['code'] ?? '');
    [$status, $payload] = $api->token([
        'grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => $redirectUri,
        'client_id' => $clientId, 'code_verifier' => $clientVerifier,
    ]);
    check('token: 200 で access_token/token_type/expires_in',
        $status === 200
        && preg_match('/^[0-9a-f]{64}$/', (string) ($payload['access_token'] ?? '')) === 1
        && ($payload['token_type'] ?? null) === 'Bearer'
        && ($payload['expires_in'] ?? null) === 2592000);
    check('token: 発行トークンは既存 auth_tokens として検証できる',
        (function () use ($db, $payload) {
            $user = $db->verifyAuthToken((string) ($payload['access_token'] ?? ''));
            return $user !== null && (int) $user['osm_id'] === 3003;
        })());
    check('token: コードは使用後削除され再利用不可',
        $api->token([
            'grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => $redirectUri,
            'client_id' => $clientId, 'code_verifier' => $clientVerifier,
        ])[0] === 400);

    // verifier 不一致・パラメータ不一致・期限切れは別のコードで検証する
    [$status, $payload] = $api->token([
        'grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => $redirectUri,
        'client_id' => $clientId, 'code_verifier' => str_repeat('w', 64),
    ]);
    check('token: 再利用済みコードは invalid_grant', ($payload['error'] ?? null) === 'invalid_grant');

    $db->createOAuthCode('code-wrong-verifier', $clientId, $redirectUri, $clientChallenge, 3003);
    [$status, $payload] = $api->token([
        'grant_type' => 'authorization_code', 'code' => 'code-wrong-verifier', 'redirect_uri' => $redirectUri,
        'client_id' => $clientId, 'code_verifier' => str_repeat('w', 64),
    ]);
    check('token: code_verifier が challenge と不一致なら 400 invalid_grant',
        $status === 400 && ($payload['error'] ?? null) === 'invalid_grant');

    $db->createOAuthCode('code-mismatch', $clientId, $redirectUri, $clientChallenge, 3003);
    check('token: redirect_uri 不一致は 400', $api->token([
        'grant_type' => 'authorization_code', 'code' => 'code-mismatch', 'redirect_uri' => 'https://evil.example.com/cb',
        'client_id' => $clientId, 'code_verifier' => $clientVerifier,
    ])[0] === 400);
    check('token: client_id 不一致は 400', $api->token([
        'grant_type' => 'authorization_code', 'code' => 'code-mismatch', 'redirect_uri' => $redirectUri,
        'client_id' => 'other-client', 'code_verifier' => $clientVerifier,
    ])[0] === 400);
    [$status, $payload] = $api->token([
        'grant_type' => 'password', 'code' => $code, 'redirect_uri' => $redirectUri,
        'client_id' => $clientId, 'code_verifier' => $clientVerifier,
    ]);
    check('token: 不正な grant_type は 400 unsupported_grant_type',
        $status === 400 && ($payload['error'] ?? null) === 'unsupported_grant_type');

    $db->createOAuthCode('code-expired', $clientId, $redirectUri, $clientChallenge, 3003, -60);
    [$status, $payload] = $api->token([
        'grant_type' => 'authorization_code', 'code' => 'code-expired', 'redirect_uri' => $redirectUri,
        'client_id' => $clientId, 'code_verifier' => $clientVerifier,
    ]);
    check('token: 期限切れコードは 400 invalid_grant',
        $status === 400 && ($payload['error'] ?? null) === 'invalid_grant');
    check('token: 期限切れコードは token 呼び出し時に掃除される', $db->getOAuthCode('code-expired') === null);

    /* 5. DB 層の期限切れ掃除 -------------------------------------------- */
    $db->createOAuthPending('state-stale', $clientId, $redirectUri, $clientChallenge, null, 'v');
    $db->pdo()->prepare('UPDATE oauth_pending SET created_at = ? WHERE state = ?')
        ->execute([gmdate('Y-m-d\TH:i:s\Z', time() - 3600), 'state-stale']);
    check('purgeExpiredOAuthPending: 期限切れの pending のみ削除',
        $db->purgeExpiredOAuthPending(600) >= 1 && $db->getOAuthPending('state-stale') === null);
    check('purgeExpiredOAuthCodes: 0 件のときは 0 を返す', $db->purgeExpiredOAuthCodes() === 0);
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);
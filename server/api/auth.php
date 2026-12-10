<?php
/**
 * 認証 API（auth.php）。
 *
 * - POST { code, code_verifier, redirect_uri }: OSM の認可コードを交換して
 *   OSM ユーザー情報を取得し、upsertUser → 自前トークン発行 →
 *   { token, userid: display_name, osm_id } を返す。
 *   外部 HTTP 呼び出し（トークン交換・ユーザー詳細取得）は呼び出し側から
 *   コールバック注入できる（スモークテストでモックするため）。
 * - GET（Bearer 必須）: { userid: display_name, osm_id }。無効トークンは 401。
 *
 * ハンドラは [HTTPステータス, レスポンス配列] を返す。HTTP 送受信は
 * ファイル末尾の実行ブロック（SCRAPBOOK_API_SMOKE 定義時はスキップ）が担う。
 */

declare(strict_types=1);

require_once __DIR__ . '/../lib/HttpUtil.php';
require_once __DIR__ . '/../lib/ScrapbookDb.php';

class AuthApi
{
    public function __construct(private ScrapbookDb $db)
    {
    }

    /**
     * @param callable(string,string,string):?string $exchangeToken
     *        (code, code_verifier, redirect_uri) => OSM アクセストークン（失敗時 null）
     * @param callable(string):?array $fetchUserDetails
     *        (accessToken) => [osm_id, display_name]（失敗時 null）
     * @return array{0:int,1:array}
     */
    public function login(array $body, callable $exchangeToken, callable $fetchUserDetails): array
    {
        $code = $body['code'] ?? null;
        $verifier = $body['code_verifier'] ?? null;
        if (!is_string($code) || $code === '' || !is_string($verifier) || $verifier === '') {
            return [400, ['error' => 'code と code_verifier は必須です']];
        }
        $accessToken = $exchangeToken($code, $verifier, (string) ($body['redirect_uri'] ?? ''));
        if ($accessToken === null) {
            return [500, ['error' => 'OSMとのトークン交換に失敗しました']];
        }
        $details = $fetchUserDetails($accessToken);
        if ($details === null) {
            return [500, ['error' => 'OSMユーザー情報の取得に失敗しました']];
        }
        [$osmId, $displayName] = $details;
        $user = $this->db->upsertUser($osmId, $displayName);
        $token = $this->db->createAuthToken($osmId);
        return [200, [
            'token' => $token,
            'userid' => $user['display_name'],
            'osm_id' => (int) $user['osm_id'],
        ]];
    }

    /** GET（Bearer 必須）: 自用户的な情報 { userid, osm_id } */
    public function me(?string $bearer): array
    {
        if ($bearer === null) {
            return [401, ['error' => '認証が必要です']];
        }
        $user = $this->db->verifyAuthToken($bearer);
        if ($user === null) {
            return [401, ['error' => '認証が必要です']];
        }
        return [200, [
            'userid' => $user['display_name'],
            'osm_id' => (int) $user['osm_id'],
        ]];
    }
}

/* ---- 実 HTTP エンドポイント（スモークテストでは実行されない） ---- */
if (!defined('SCRAPBOOK_API_SMOKE')) {
    HttpUtil::sendCors();
    $db = new ScrapbookDb();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') {
            [$status, $payload] = (new AuthApi($db))->me(HttpUtil::bearerToken());
        } elseif ($method === 'POST') {
            $config = HttpUtil::loadConfig();
            if ($config === null) {
                $status = 500;
                $payload = ['error' => 'サーバー設定が未完了です'];
            } else {
                [$status, $payload] = (new AuthApi($db))->login(
                    HttpUtil::jsonBody(),
                    fn (string $code, string $verifier, string $redirectUri) => HttpUtil::osmExchangeToken($config, $code, $verifier, $redirectUri),
                    fn (string $accessToken) => HttpUtil::osmUserDetails($accessToken)
                );
            }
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
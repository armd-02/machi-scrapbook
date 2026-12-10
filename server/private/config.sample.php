<?php
/**
 * サーバー設定の雛形。
 *
 * デプロイ時に server/private/config.php としてコピーし、
 * 実際の値を記入する（config.php はリポジトリ管理外・.htaccess で Web 遮断済み）。
 *
 *   cp server/private/config.sample.php server/private/config.php
 *
 * 各値の入手先:
 * - osm_client_id / osm_client_secret: https://www.openstreetmap.org/settings/applications
 *   （OAuth2 登録時に 발급。リダイレクト URI は osm_redirect_uri と一致させる）
 * - osm_redirect_uri: フロントエンドのコールバック URL
 *   （公開サイトでは https://machi-scrapbook.openacrossbase.net/... を想定）
 */

declare(strict_types=1);

return [
    'osm_client_id' => 'YOUR_OSM_CLIENT_ID',
    'osm_client_secret' => '', // 公開クライアント（PKCE のみ）なら空でよい
    'osm_redirect_uri' => 'https://machi-scrapbook.openacrossbase.net/oauth/callback/',
];
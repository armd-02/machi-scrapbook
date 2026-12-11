<?php
/**
 * まちデータ帳 MCP サーバー（Streamable HTTP・ステートレス）。
 *
 * - POST で JSON-RPC 2.0 を受ける（MCP Streamable HTTP の POST 側）
 * - 対応メソッド: initialize / ping / tools/list / tools/call
 * - 通知（id の無いメッセージ）には 202 空応答
 * - add_to_book は Authorization: Bearer <トークン> で認証する
 *
 * 起動例（開発）:
 *   php -S localhost:8090 server/mcp.php
 */

declare(strict_types=1);

require __DIR__ . '/lib/ScrapbookDb.php';
require __DIR__ . '/lib/McpServer.php';

// 実物の SearchService があればそれを、なければスタブを読む
$libDir = __DIR__ . '/lib';
if (file_exists($libDir . '/SearchService.php')) {
    require $libDir . '/SearchService.php';
} else {
    require $libDir . '/SearchService.stub.php';
}

// 種別データ（無い場合は空）
$taxonomyPath = __DIR__ . '/data/taxonomy.json';
$taxonomy = is_file($taxonomyPath)
    ? (json_decode((string) file_get_contents($taxonomyPath), true) ?: ['categories' => []])
    : ['categories' => []];

if ((($_SERVER['REQUEST_METHOD'] ?? 'POST')) !== 'POST') {
    http_response_code(405);
    header('Content-Type: application/json');
    echo json_encode(['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32000, 'message' => 'POST only']], JSON_UNESCAPED_UNICODE);
    exit;
}

$body = (string) file_get_contents('php://input');
$request = json_decode($body, true);
if (!is_array($request)) {
    http_response_code(200);
    header('Content-Type: application/json');
    echo json_encode(['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32700, 'message' => 'Parse error']], JSON_UNESCAPED_UNICODE);
    exit;
}

// 認証トークン（add_to_book 用）
// 共有ホスティング（CGI/FastCGI）では Authorization ヘッダーが
// $_SERVER に入らないことがあるため、複数の経路を確認する
$token = null;
$auth = $_SERVER['HTTP_AUTHORIZATION']
    ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION']
    ?? '';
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
    if ($token === '') {
        $token = null;
    }
}

$server = new McpServer($taxonomy, new SearchService(), new ScrapbookDb());
$response = $server->handle($request, $token);

if ($response === null) {
    // 通知: 202 空応答
    http_response_code(202);
    exit;
}

if (isset($response['result']['_meta']['mcp/www_authenticate'])) {
    http_response_code(401);
    header('WWW-Authenticate: ' . McpServer::AUTH_CHALLENGE);
} else {
    http_response_code(200);
}
header('Content-Type: application/json');
echo json_encode($response, JSON_UNESCAPED_UNICODE);

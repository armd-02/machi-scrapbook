<?php
/**
 * CMM（community_mapmaker）一括書き込みクライアント。
 *
 * POST {baseUrl}/api/activities-batch.php
 * - Authorization: Bearer <token>
 * - Content-Type: application/json
 * - body: { app: 'machi-scrapbook', creates: [...], updates: [...], deletes: [...] }
 * - 応答: { status: 'ok', created: [...], updated: [...], deleted: [...] }
 *
 * フロント（src/utils/cmmOsmSession.js の session.writeBatch）と同一の呼び出し形。
 * curl 拡張に依存せず stream 関数で通信する。
 * テスト用に writeBatch をオーバーライドできる（final にしていない）。
 */

class CmmClient
{
    public const APP_KEY = 'machi-scrapbook';

    public function __construct(private string $baseUrl = 'https://cmapmaker.openacrossbase.net') {}

    /**
     * 変更（creates/updates/deletes）を一括送信する。
     * @return array サーバー応答（{status, created, updated, deleted}）
     * @throws CmmClientException
     */
    public function writeBatch(string $token, array $changes): array
    {
        $payload = ['app' => self::APP_KEY];
        foreach (['creates', 'updates', 'deletes'] as $key) {
            if (isset($changes[$key]) && is_array($changes[$key])) {
                $payload[$key] = $changes[$key];
            }
        }
        $body = json_encode($payload, JSON_UNESCAPED_UNICODE);

        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => implode("\r\n", [
                'Content-Type: application/json',
                'Accept: application/json',
                'Authorization: Bearer ' . $token,
                'Content-Length: ' . strlen($body),
            ]),
            'content' => $body,
            'ignore_errors' => true,
            'timeout' => 30,
        ]]);
        $response = @file_get_contents($this->baseUrl . '/api/activities-batch.php', false, $context);

        $status = 0;
        if (isset((function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : ($http_response_header ?? []))[0]) && preg_match('#^HTTP/\S+\s(\d+)#', (function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : ($http_response_header ?? []))[0], $m)) {
            $status = (int) $m[1];
        }
        $decoded = ($response === false) ? null : json_decode((string) $response, true);

        if ($response === false || $status < 200 || $status >= 300) {
            throw new CmmClientException(self::messageFor($status, $decoded), self::kindFor($status), $status);
        }
        if (!is_array($decoded) || ($decoded['status'] ?? null) !== 'ok'
            || !is_array($decoded['created'] ?? null) || !is_array($decoded['updated'] ?? null) || !is_array($decoded['deleted'] ?? null)) {
            throw new CmmClientException('一括書き込みの応答形式が不正です。', 'network', $status);
        }
        return $decoded;
    }

    private static function kindFor(int $status): string
    {
        return match ($status) {
            401 => 'auth',
            403 => 'permission',
            422 => 'validation',
            default => 'network',
        };
    }

    private static function messageFor(int $status, ?array $decoded): string
    {
        if (is_array($decoded) && is_string($decoded['message'] ?? null)) {
            return $decoded['message'];
        }
        return $status > 0 ? 'HTTP ' . $status : '接続できませんでした';
    }
}

class CmmClientException extends RuntimeException
{
    /**
     * @param string      $message
     * @param string      $kind   'auth' / 'permission' / 'validation' / 'network'
     * @param int|null    $status HTTP ステータスコード（通信不能時は null）
     */
    public function __construct(string $message, public readonly string $kind = 'network', public readonly ?int $status = null)
    {
        parent::__construct($message);
    }
}

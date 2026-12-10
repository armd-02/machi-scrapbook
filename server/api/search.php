<?php
declare(strict_types=1);

require_once __DIR__ . '/../lib/SearchService.php';

header('Content-Type: application/json; charset=utf-8');
$status = 200;
try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        throw new InvalidArgumentException('POST で JSON を送信してください。');
    }
    try {
        $body = json_decode((string) file_get_contents('php://input'), false, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new InvalidArgumentException('リクエストの JSON が不正です。', 0, $error);
    }
    if (!$body instanceof stdClass) {
        throw new InvalidArgumentException('JSON オブジェクトを指定してください。');
    }
    $params = get_object_vars($body);
    foreach (['bbox', 'filters'] as $key) {
        if (array_key_exists($key, $params)) {
            if (!$params[$key] instanceof stdClass) {
                throw new InvalidArgumentException("$key は JSON オブジェクトで指定してください。");
            }
            $params[$key] = get_object_vars($params[$key]);
        }
    }
    $response = searchFacilities($params);
} catch (InvalidArgumentException $error) {
    $status = 400;
    $response = ['error' => ['code' => 'invalid_request', 'message' => $error->getMessage()]];
} catch (Throwable $error) {
    error_log('Facility search: ' . $error->getMessage());
    $status = 502;
    $response = ['error' => ['code' => 'search_unavailable', 'message' => '施設検索結果を取得できませんでした。']];
}

http_response_code($status);
echo json_encode($response, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);

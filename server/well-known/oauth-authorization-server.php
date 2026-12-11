<?php

declare(strict_types=1);

$issuer = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server';
$oauth = $issuer . '/api/oauth.php?action=';

header('Content-Type: application/json');
echo json_encode([
    'issuer' => $issuer,
    'authorization_endpoint' => $oauth . 'authorize',
    'token_endpoint' => $oauth . 'token',
    'registration_endpoint' => $oauth . 'register',
    'response_types_supported' => ['code'],
    'grant_types_supported' => ['authorization_code'],
    'code_challenge_methods_supported' => ['S256'],
    'token_endpoint_auth_methods_supported' => ['none'],
], JSON_UNESCAPED_SLASHES);

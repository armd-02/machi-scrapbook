<?php

declare(strict_types=1);

$issuer = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server';

header('Content-Type: application/json');
echo json_encode([
    'resource' => $issuer . '/mcp.php',
    'authorization_servers' => [$issuer],
    'bearer_methods_supported' => ['header'],
], JSON_UNESCAPED_SLASHES);

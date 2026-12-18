<?php
/**
 * OGP 画像 API（api/ogp.php）のスモークテスト。
 *
 * 一時 DB＋モック HTTP（写真・タイル取得の差し替え）で自己完結する。
 * OgpApi のハンドラを直接呼び出し、info（説明文）と image（PNG 生成・
 * サーバー側キャッシュ・updated_at 変化時の再生成）を検証する。
 * 画像の検証には GD 拡張が必要（imagepng 等）。
 *
 * 実行: php -n server/tests/ogp_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

define('SCRAPBOOK_API_SMOKE', true); // api/*.php の実 HTTP 実行ブロックをスキップさせる

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/ScrapbookDb.php';
require $serverDir . '/lib/HttpUtil.php';
require $serverDir . '/lib/OgpImage.php';
require $serverDir . '/lib/OgpPhoto.php';
require $serverDir . '/api/ogp.php';

if (!OgpImage::available()) {
    fwrite(STDERR, "GD 拡張がないためこのテストを実行できません（php -m に gd が必要）\n");
    exit(1);
}

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook_ogp_smoke_');
$cacheDir = tempnam(sys_get_temp_dir(), 'scrapbook_ogp_cache_');
if ($dbPath === false || $cacheDir === false) {
    fwrite(STDERR, "一時ファイルを作成できませんでした\n");
    exit(1);
}
unlink($cacheDir); // tempnam はファイルを作るのでディレクトリとして作り直す
mkdir($cacheDir, 0777, true);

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

/** 単色の PNG バイト列を作る（モックの写真・タイル用） */
function makePng(int $w, int $h, int $r, int $g, int $b): string
{
    $img = imagecreatetruecolor($w, $h);
    $color = imagecolorallocate($img, $r, $g, $b);
    imagefilledrectangle($img, 0, 0, $w, $h, $color);
    ob_start();
    imagepng($img);
    $bytes = (string) ob_get_clean();
    imagedestroy($img);
    return $bytes;
}

/** PNG バイト列として 1200x630 かを判定する */
function isOgpPng(string $bytes): bool
{
    $info = @getimagesizefromstring($bytes);
    return is_array($info)
        && ($info[0] ?? 0) === 1200
        && ($info[1] ?? 0) === 630
        && ($info['mime'] ?? '') === 'image/png';
}

try {
    $db = new ScrapbookDb($dbPath);
    $db->upsertUser(111, 'たろう');
    $db->upsertUser(222, 'はなこ');

    // 写真（直接 URL）のある公開冊子
    $db->upsertBook(111, 'walk-1', [
        'name' => 'たろうのさんぽ',
        'description' => '日帰りさんぽのメモ',
        'is_public' => 1,
        'theme' => 'natural',
    ]);
    $book1 = $db->getBook(111, 'walk-1');
    $db->upsertMemo((int) $book1['id'], 'node/1', [
        'name' => 'テスト寺',
        'memo' => '写真付きの施設',
        'tags_json' => json_encode(['image' => 'https://upload.wikimedia.org/wikipedia/commons/test/photo.jpg']),
        'latitude' => 35.0,
        'longitude' => 135.7,
    ]);

    // wikidata タグ経由で写真を解決する公開冊子（はなこ所有）
    $db->upsertBook(222, 'walk-2', ['name' => 'はなこのさんぽ', 'is_public' => 1]);
    $book2 = $db->getBook(222, 'walk-2');
    $db->upsertMemo((int) $book2['id'], 'node/2', [
        'name' => 'テスト城',
        'tags_json' => json_encode(['wikidata' => 'Q999']),
        'latitude' => 34.8,
        'longitude' => 135.4,
    ]);

    // 写真なし・座標ありの非公開冊子（地図フォールバックの材料には使われないこと）
    $db->upsertBook(111, 'private-1', ['name' => 'ひみつ', 'is_public' => 0]);
    $privateBook = $db->getBook(111, 'private-1');
    $db->upsertMemo((int) $privateBook['id'], 'node/3', ['name' => '秘密', 'latitude' => 34.0, 'longitude' => 135.0]);

    // 削除済みの公開冊子
    $db->upsertBook(111, 'deleted-1', ['name' => '消えた冊子', 'is_public' => 1]);
    $db->softDeleteBook(111, 'deleted-1');

    // モック HTTP: 写真・Wikidata・Commons・タイルの URL をさばく
    $calls = [];
    $httpGet = function (string $url) use (&$calls): ?string {
        $calls[] = $url;
        if ($url === 'https://upload.wikimedia.org/wikipedia/commons/test/photo.jpg') {
            return makePng(800, 400, 200, 120, 60); // 写真（横長）
        }
        if (str_contains($url, 'www.wikidata.org/w/api.php')) {
            return json_encode([
                'claims' => ['P18' => [[
                    'rank' => 'preferred',
                    'mainsnak' => ['datavalue' => ['value' => 'File:TestCastle.jpg']],
                ]]],
            ]);
        }
        if (str_contains($url, 'commons.wikimedia.org/w/api.php')) {
            return json_encode([
                'query' => ['pages' => [[
                    'title' => 'File:TestCastle.jpg',
                    'imageinfo' => [[
                        'thumburl' => 'https://upload.wikimedia.org/wikipedia/commons/test/castle.jpg',
                    ]],
                ]]],
            ]);
        }
        if ($url === 'https://upload.wikimedia.org/wikipedia/commons/test/castle.jpg') {
            return makePng(500, 900, 60, 120, 200); // 写真（縦長）
        }
        if (str_starts_with($url, 'https://tile.openstreetmap.jp/')) {
            return makePng(256, 256, 230, 230, 220); // ラスタタイル
        }
        return null;
    };

    $api = new OgpApi($db, $httpGet, $cacheDir);

    // --- info: 冊子指定 ---
    [$status, $payload] = $api->info('たろう', 'walk-1');
    check('info 冊子指定: 200 を返す', $status === 200);
    check('info 冊子指定: 冊子名・作者名・説明・件数を返す',
        ($payload['book_name'] ?? '') === 'たろうのさんぽ'
        && ($payload['owner_display_name'] ?? '') === 'たろう'
        && ($payload['memo_count'] ?? -1) === 1);
    check('info 冊子指定: image_url に userid と book_key が含まれる',
        str_contains($payload['image_url'] ?? '', 'action=image')
        && str_contains($payload['image_url'] ?? '', 'userid=111')
        && str_contains($payload['image_url'] ?? '', 'book_key=walk-1'));

    // --- info: userid のみ / 全体 ---
    [$status, $payload] = $api->info('111', null);
    check('info userid のみ: 作者名と公開冊子数を返す',
        $status === 200 && ($payload['owner_display_name'] ?? '') === 'たろう' && ($payload['book_count'] ?? -1) === 1);
    [$status, $payload] = $api->info(null, null);
    check('info 引数なし: 全体の公開冊子数を返す',
        $status === 200 && ($payload['book_count'] ?? -1) === 2);

    // --- info: 非公開・削除済み・不在は 404 ---
    [$status] = $api->info('たろう', 'private-1');
    check('info 非公開冊子: 404', $status === 404);
    [$status] = $api->info('たろう', 'deleted-1');
    check('info 削除済み冊子: 404', $status === 404);
    [$status] = $api->info('だれか', 'walk-1');
    check('info 不在のユーザー: 404', $status === 404);

    // --- image: 写真優先（直接 URL の image タグ） ---
    $calls = [];
    [$status, $result] = $api->image('111', 'walk-1');
    check('image 冊子指定: 200 を返す', $status === 200);
    check('image 冊子指定: 1200x630 の PNG', ($result['body'] ?? '') !== '' && isOgpPng($result['body']));
    check('image 冊子指定: Cache-Control と ETag を付ける',
        ($result['cache_control'] ?? '') !== '' && str_starts_with($result['etag'] ?? '', '"'));
    check('image 冊子指定: 写真 URL だけを取得しタイルは取得しない',
        $calls === ['https://upload.wikimedia.org/wikipedia/commons/test/photo.jpg']);
    $firstBody = $result['body'];
    $firstCached = $result['cached'] ?? null;

    // --- image: サーバー側キャッシュ（2回目は HTTP 取得しない） ---
    $calls = [];
    [$status, $result2] = $api->image('111', 'walk-1');
    check('image キャッシュ: 2回目は同じ画像を返す',
        $status === 200 && ($result2['body'] ?? '') === $firstBody && ($firstCached ?? true) === false && ($result2['cached'] ?? false) === true);
    check('image キャッシュ: 2回目は HTTP 取得が発生しない', $calls === []);

    // --- image: 冊子の updated_at が変わったら再生成する ---
    $db->pdo()->exec("UPDATE books SET updated_at = '2026-12-18T12:00:00Z' WHERE book_key = 'walk-1'");
    $calls = [];
    [$status, $result3] = $api->image('111', 'walk-1');
    check('image 再生成: updated_at 変更後はキャッシュを使わず作り直す',
        $status === 200 && ($result3['cached'] ?? true) === false
        && $calls === ['https://upload.wikimedia.org/wikipedia/commons/test/photo.jpg']);

    // --- image: wikidata タグ経由の写真解決（P18 → Commons imageinfo） ---
    $calls = [];
    [$status, $result] = $api->image('はなこ', 'walk-2');
    check('image wikidata 解決: 200 で 1200x630 の PNG', $status === 200 && isOgpPng($result['body'] ?? ''));
    check('image wikidata 解決: Wikidata・Commons・写真の順に取得する',
        $calls === [
            'https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=Q999&property=P18&format=json&formatversion=2',
            'https://commons.wikimedia.org/w/api.php?action=query&titles=File%3ATestCastle.jpg&prop=imageinfo&iiprop=url&iiurlwidth=1200&format=json&formatversion=2',
            'https://upload.wikimedia.org/wikipedia/commons/test/castle.jpg',
        ]);

    // --- image: 写真なしの冊子は地図フォールバック（タイル＋ピン＋帰属） ---
    $db->upsertBook(222, 'map-1', ['name' => '地図のみの冊子', 'is_public' => 1]);
    $mapBook = $db->getBook(222, 'map-1');
    $db->upsertMemo((int) $mapBook['id'], 'node/4', ['name' => '座標だけ', 'latitude' => 34.9, 'longitude' => 135.5]);
    $calls = [];
    [$status, $result] = $api->image('222', 'map-1');
    check('image 地図フォールバック: 200 で 1200x630 の PNG', $status === 200 && isOgpPng($result['body'] ?? ''));
    check('image 地図フォールバック: ラスタタイルを取得する',
        count($calls) > 0 && $calls === array_values(array_filter($calls, static fn ($u) => str_starts_with($u, 'https://tile.openstreetmap.jp/'))));

    // --- image: userid のみは最新の公開冊子で描画する ---
    $calls = [];
    [$status, $result] = $api->image('222', null);
    check('image userid のみ: 最新の公開冊子（map-1）の地図で描画する',
        $status === 200 && isOgpPng($result['body'] ?? '')
        && count($calls) > 0 && str_starts_with($calls[0], 'https://tile.openstreetmap.jp/'));

    // --- image: 引数なしは全体の地図（全公開冊子の座標） ---
    $calls = [];
    [$status, $result] = $api->image(null, null);
    check('image 引数なし: 200 で 1200x630 の PNG', $status === 200 && isOgpPng($result['body'] ?? ''));

    // --- image: 非公開・削除済みは 404 ---
    [$status] = $api->image('111', 'private-1');
    check('image 非公開冊子: 404', $status === 404);
    [$status] = $api->image('111', 'deleted-1');
    check('image 削除済み冊子: 404', $status === 404);

    // --- OgpPhoto のタグ解釈（クライアントと同じ規則） ---
    check('parseWikidataTag: ; 区切りの最初の有効な QID',
        OgpPhoto::parseWikidataTag('invalid;Q42;Q7') === 'Q42' && OgpPhoto::parseWikidataTag('bad') === null);
    check('parseWikipediaTag: 言語コード付きと無しを解釈する',
        OgpPhoto::parseWikipediaTag('ja:清水寺') === ['lang' => 'ja', 'title' => '清水寺']
        && OgpPhoto::parseWikipediaTag('清水寺') === ['lang' => 'ja', 'title' => '清水寺']
        && OgpPhoto::parseWikipediaTag(null) === null);
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
    if (is_dir($cacheDir)) {
        foreach (glob($cacheDir . '/*') ?: [] as $f) {
            unlink($f);
        }
        rmdir($cacheDir);
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);
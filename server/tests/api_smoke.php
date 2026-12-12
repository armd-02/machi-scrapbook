<?php
/**
 * JSON API（auth / books / memos / sync）のスモークテスト。
 *
 * 一時 DB＋モック HTTP（OSM 呼び出しの差し替え）で自己完結する。
 * 実 HTTP を経由させず、各 Api クラスのハンドラを直接呼び出して検証する。
 *
 * 実行: php -n server/tests/api_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

define('SCRAPBOOK_API_SMOKE', true); // api/*.php の実 HTTP 実行ブロックをスキップさせる

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/ScrapbookDb.php';
require $serverDir . '/lib/HttpUtil.php';
require $serverDir . '/api/auth.php';
require $serverDir . '/api/books.php';
require $serverDir . '/api/memos.php';
require $serverDir . '/api/sync.php';

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook_api_smoke_');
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

try {
    $db = new ScrapbookDb($dbPath);
    $authApi = new AuthApi($db);
    $booksApi = new BooksApi($db);
    $memosApi = new MemosApi($db);
    $syncApi = new SyncApi($db);

    /* 1. 認証フロー（モック OSM 応答 → トークン発行 → GET auth） --------- */
    $exchangeCalls = [];
    $exchangeToken = function (string $code, string $verifier, string $redirectUri) use (&$exchangeCalls): ?string {
        $exchangeCalls[] = [$code, $verifier, $redirectUri];
        return $code === 'good-code' ? 'mock-access-token' : null;
    };
    $fetchUserDetails = function (string $accessToken): ?array {
        return $accessToken === 'mock-access-token' ? [1001, 'SakaYama'] : null;
    };

    [$status, $payload] = $authApi->login(
        ['code' => 'good-code', 'code_verifier' => 'verifier-1', 'redirect_uri' => 'https://example.net/cb'],
        $exchangeToken,
        $fetchUserDetails
    );
    check('login: 200 で token/userid/osm_id', $status === 200
        && preg_match('/^[0-9a-f]{64}$/', (string) ($payload['token'] ?? '')) === 1
        && ($payload['userid'] ?? null) === 'SakaYama'
        && ($payload['osm_id'] ?? null) === 1001);
    check('login: code/code_verifier/redirect_uri が exchange に渡った',
        $exchangeCalls[0] === ['good-code', 'verifier-1', 'https://example.net/cb']);

    $token = $payload['token'];
    [$status, $payload] = $authApi->login(['code' => 'bad-code', 'code_verifier' => 'v', 'redirect_uri' => ''], $exchangeToken, $fetchUserDetails);
    check('login: OSM 交換失敗は 500', $status === 500 && isset($payload['error']));
    [$status, $payload] = $authApi->login(['code_verifier' => 'v'], $exchangeToken, $fetchUserDetails);
    check('login: code 無しは 400', $status === 400);

    [$status, $payload] = $authApi->me($token);
    check('me: 有効トークンで userid/osm_id', $status === 200
        && ($payload['userid'] ?? null) === 'SakaYama' && ($payload['osm_id'] ?? null) === 1001);
    [$status, $payload] = $authApi->me(null);
    check('me: トークンなしは 401', $status === 401);
    [$status, $payload] = $authApi->me(str_repeat('0', 64));
    check('me: 無効トークンは 401', $status === 401);

    /* 別のユーザー（他人）を用意する */
    $db->upsertUser(2002, 'OtherUser');
    $otherToken = $db->createAuthToken(2002);

    /* 2. 冊子 upsert と公開一覧・説明文の保存・取得 ---------------------- */
    [$status, $payload] = $booksApi->upsertMine($token, ['book_key' => 'book-1', 'name' => 'まちの本', 'description' => '説明文A', 'theme' => 'sky']);
    check('books upsert: 新規作成', $status === 200
        && ($payload['book']['book_key'] ?? null) === 'book-1'
        && ($payload['book']['name'] ?? null) === 'まちの本'
        && ($payload['book']['description'] ?? null) === '説明文A'
        && ($payload['book']['is_public'] ?? null) === 1);

    [$status, $payload] = $booksApi->upsertMine($token, ['book_key' => 'book-1', 'name' => '改題後']);
    check('books upsert: テーマを省略しても保持される', $payload['book']['theme'] === 'sky');
    check('books upsert: 不正テーマを拒否', $booksApi->upsertMine($token, ['book_key' => 'book-1', 'theme' => 'invalid'])[0] === 400);
    check('books upsert: 部分更新で description が保持される',
        $status === 200
        && ($payload['book']['name'] ?? null) === '改題後'
        && ($payload['book']['description'] ?? null) === '説明文A');

    [$status, $payload] = $booksApi->upsertMine($token, ['book_key' => 'private-book', 'name' => '非公開の本', 'is_public' => false]);
    check('books upsert: is_public=false で非公開作成', $status === 200 && ($payload['book']['is_public'] ?? null) === 0);

    [$status, $payload] = $booksApi->upsertMine(null, ['book_key' => 'book-1']);
    check('books upsert: トークンなしは 401', $status === 401);
    [$status, $payload] = $booksApi->upsertMine($token, ['book_key' => '不正 key!']);
    check('books upsert: 不正な book_key は 400', $status === 400);

    [$status, $payload] = $booksApi->listPublic('SakaYama');
    check('books list(?user): 公開冊子のみ 1 件（非公開は出ない）', $status === 200
        && count($payload['books'] ?? []) === 1
        && ($payload['books'][0]['book_key'] ?? null) === 'book-1');
    $listed = $payload['books'][0] ?? [];
    check('books list: book_key/name/description/memo_count/owner_display_name/updated_at を含む',
        $listed['theme'] === 'sky' && isset($listed['book_key'], $listed['name'], $listed['description'], $listed['memo_count'], $listed['owner_display_name'], $listed['updated_at'])
        && ($listed['description'] ?? null) === '説明文A'
        && ($listed['owner_display_name'] ?? null) === 'SakaYama');
    check('books list(?user=osm_id): osm_id 指定でも同じ', $booksApi->listPublic('1001')[0] === 200
        && count($booksApi->listPublic('1001')[1]['books'] ?? []) === 1);
    [$status, $payload] = $booksApi->listPublic();
    check('books list(user なし): 全利用者の公開冊子 1 件', $status === 200 && count($payload['books'] ?? []) === 1);
    check('books list: 存在しない利用者は 404', $booksApi->listPublic('Nobody')[0] === 404);
    check('books list: 非公開利用者の公開一覧にも非公開冊子は出ない', $booksApi->listPublic('OtherUser')[0] === 200
        && count($booksApi->listPublic('OtherUser')[1]['books'] ?? []) === 0);

    /* 3. メモ作成（sync creates）→ 公開取得 ----------------------------- */
    [$status, $payload] = $syncApi->sync($token, [
        'books' => [],
        'creates' => [
            ['book_key' => 'book-1', 'osmid' => 'node/1001', 'name' => 'カフェA', 'memo' => 'コーヒー favourite',
             'rating' => 4, 'tags' => ['amenity' => 'cafe'], 'latitude' => 35.678, 'longitude' => 139.755],
        ],
        'updates' => [],
        'deletes' => [],
    ]);
    check('sync creates: 200 で created に osmid/book_key/id', $status === 200
        && ($payload['created'][0]['osmid'] ?? null) === 'node/1001'
        && ($payload['created'][0]['book_key'] ?? null) === 'book-1'
        && is_int($payload['created'][0]['id'] ?? null));

    [$status, $payload] = $memosApi->listByBook('SakaYama', 'book-1');
    $memo = $payload['memos'][0] ?? [];
    check('memos listByBook: 公開取得で 1 件', $status === 200 && count($payload['memos'] ?? []) === 1);
    check('memos: tags がオブジェクトで返る', ($memo['tags'] ?? null) === ['amenity' => 'cafe']);
    check('memos: id/osmid/name/memo/rating/book_key/book_name/座標/日時',
        ($memo['osmid'] ?? null) === 'node/1001' && ($memo['name'] ?? null) === 'カフェA'
        && ($memo['rating'] ?? null) === 4
        && ($memo['book_key'] ?? null) === 'book-1' && ($memo['book_name'] ?? null) === '改題後'
        && ($memo['latitude'] ?? null) === 35.678 && ($memo['longitude'] ?? null) === 139.755
        && isset($memo['created_at'], $memo['updated_at']));

    check('memos listByBook: 非公開冊子は 404', $memosApi->listByBook('SakaYama', 'private-book')[0] === 404);
    check('memos listByBook: 存在しない冊子は 404', $memosApi->listByBook('SakaYama', 'no-such')[0] === 404);
    check('memos listByBook: 存在しない利用者は 404', $memosApi->listByBook('Nobody', 'book-1')[0] === 404);

    [$status, $payload] = $memosApi->listByOwner('SakaYama');
    check('memos listByOwner: 公開冊子のメモ 1 件で book_key/book_name 付き', $status === 200
        && count($payload['memos'] ?? []) === 1
        && ($payload['memos'][0]['book_key'] ?? null) === 'book-1');

    /* 4. 同期の取得側（Bearer あり・user なし） -------------------------- */
    [$status, $payload] = $memosApi->mine($token);
    check('memos mine: books は非公開含む全冊子 2 件', $status === 200 && count($payload['books'] ?? []) === 2);
    check('memos mine: memos は削除済み除く', count($payload['memos'] ?? []) === 1);
    check('memos mine: 無効トークンは 401', $memosApi->mine('nope')[0] === 401);

    /* 5. sync の updates / deletes・他人のメモ削除 ----------------------- */
    $memoId = (int) $payload['memos'][0]['id'];
    [$status, $payload] = $syncApi->sync($token, [
        'books' => [],
        'creates' => [],
        'updates' => [
            ['id' => $memoId, 'book_key' => 'book-1', 'osmid' => 'node/1001', 'memo' => 'メモ更新', 'rating' => 5],
        ],
        'deletes' => [],
    ]);
    check('sync updates: 更新成功で updated に id', $status === 200
        && ($payload['updated'][0]['id'] ?? null) === $memoId
        && ($payload['updated'][0]['osmid'] ?? null) === 'node/1001');
    check('sync updates: 更新内容が反映される', (function () use ($memosApi) {
        $memos = $memosApi->listByBook('SakaYama', 'book-1')[1]['memos'] ?? [];
        return ($memos[0]['memo'] ?? null) === 'メモ更新' && ($memos[0]['rating'] ?? null) === 5;
    })());

    // 他人（OtherUser）のメモを新設し、SakaYama から削除しても消えないこと
    $otherBook = $db->upsertBook(2002, 'other-book', ['name' => 'Other']);
    $otherMemo = $db->upsertMemo((int) $otherBook['id'], 'node/9999', ['name' => '他人のメモ']);
    $otherMemoId = (int) $otherMemo['id'];
    [$status, $payload] = $syncApi->sync($token, [
        'books' => [],
        'creates' => [],
        'updates' => [],
        'deletes' => [$otherMemoId],
    ]);
    check('sync deletes: 他人の id は無視（deleted 空）', $status === 200 && ($payload['deleted'] ?? null) === []);
    check('sync deletes: 他人のメモは削除されていない',
        $db->listMemosByBook((int) $otherBook['id'], true)[0]['deleted_at'] === null);

    [$status, $payload] = $syncApi->sync($token, [
        'books' => [],
        'creates' => [],
        'updates' => [],
        'deletes' => [$memoId],
    ]);
    check('sync deletes: 自分のメモは論理削除され deleted に入る', $status === 200
        && ($payload['deleted'] ?? null) === [$memoId]);
    check('sync deletes: 削除済みは公開一覧に出ない', count($memosApi->listByBook('SakaYama', 'book-1')[1]['memos'] ?? []) === 0);

    // books を先に upsert すれば creates の book_key が解決される
    [$status, $payload] = $syncApi->sync($token, [
        'books' => [['book_key' => 'book-2', 'name' => '新しい冊子', 'description' => '説明文B', 'theme' => 'sakura']],
        'creates' => [['book_key' => 'book-2', 'osmid' => 'way/2002', 'name' => '店B', 'memo' => '']],
        'updates' => [],
        'deletes' => [],
    ]);
    check('sync: 冊子のテーマを保存', $db->getBook(1001, 'book-2')['theme'] === 'sakura');
    check('sync: books 先行 upsert で creates の book_key が解決される', $status === 200
        && ($payload['created'][0]['book_key'] ?? null) === 'book-2');
    check('sync: 存在しない book_key の creates は 404', $syncApi->sync($token, [
        'creates' => [['book_key' => 'no-such', 'osmid' => 'node/1']],
    ])[0] === 404);
    $db->upsertBook(2002, 'book-2', ['name' => '別アカウントの同じキー']);
    check('冊子削除は正常に反映される', $syncApi->sync($token, ['deleted_books' => ['book-2']])[0] === 200);
    [$status, $stale] = $syncApi->sync($token, [
        'books' => [['book_key' => 'book-2', 'name' => '古い端末の冊子', 'is_public' => true]],
        'creates' => [['book_key' => 'book-2', 'osmid' => 'node/3333']],
    ]);
    check('古い端末から冊子とメモを再送しても復活しない', $status === 200
        && $stale['created'] === [] && $memosApi->listByBook('SakaYama', 'book-2')[0] === 404);
    [, $snapshot] = $memosApi->mine($token);
    check('認証済みの同期取得は削除キーを返し、削除冊子とメモを除く',
        $snapshot['deleted_books'] === ['book-2']
        && !in_array('book-2', array_column($snapshot['books'], 'book_key'), true)
        && !in_array('book-2', array_column($snapshot['memos'], 'book_key'), true));
    check('別アカウントの同じ冊子キーには影響しない',
        $memosApi->listByBook('OtherUser', 'book-2')[0] === 200);
    check('sync: トークンなしは 401', $syncApi->sync(null, [])[0] === 401);
    check('sync: 無効トークンは 401', $syncApi->sync('nope', [])[0] === 401);
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);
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
require $serverDir . '/api/ratings.php';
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
    $ratingsApi = new RatingsApi($db);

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

    /* 6. 公開冊子評価（ratings） ----------------------------------------- */
    // 匿名評価者（rater_token）での評価登録。レスポンスは更新後の平均と件数
    $anonToken = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    [$status, $payload] = $ratingsApi->rate(null, [
        'user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => 4, 'rater_token' => $anonToken,
    ]);
    check('rate: 匿名トークンで公開冊子を評価できる（平均と件数・自分の評価）', $status === 200
        && ($payload['rating']['avg'] ?? null) === 4.0
        && ($payload['rating']['count'] ?? null) === 1
        && ($payload['rating']['my_rating'] ?? null) === 4);

    // 同一評価者の再評価は上書き（件数はそのまま・平均が更新される）
    [$status, $payload] = $ratingsApi->rate(null, [
        'user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => 2, 'rater_token' => $anonToken,
    ]);
    check('rate: 同一評価者の再評価は上書き（件数 1 のまま）', $status === 200
        && ($payload['rating']['count'] ?? null) === 1 && ($payload['rating']['my_rating'] ?? null) === 2);

    // stars の検証（1〜5 以外はエラー）
    foreach ([0, 6, -1, 4.5, 'abc', null] as $bad) {
        check("rate: stars=" . var_export($bad, true) . " は 400",
            $ratingsApi->rate(null, ['user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => $bad, 'rater_token' => $anonToken])[0] === 400);
    }

    // 公開冊子以外・不明な利用者/冊子はエラー
    check('rate: 非公開冊子は 403', $ratingsApi->rate(null, [
        'user' => 'SakaYama', 'book_key' => 'private-book', 'stars' => 5, 'rater_token' => $anonToken,
    ])[0] === 403);
    check('rate: 存在しない利用者は 404', $ratingsApi->rate(null, [
        'user' => 'Nobody', 'book_key' => 'book-1', 'stars' => 5, 'rater_token' => $anonToken,
    ])[0] === 404);
    check('rate: 存在しない冊子は 404', $ratingsApi->rate(null, [
        'user' => 'SakaYama', 'book_key' => 'no-such', 'stars' => 5, 'rater_token' => $anonToken,
    ])[0] === 404);

    // 評価者識別子の必須性
    check('rate: rater_token 無し（未ログイン）は 400', $ratingsApi->rate(null, [
        'user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => 5,
    ])[0] === 400);
    check('rate: 不正な形式の rater_token は 400', $ratingsApi->rate(null, [
        'user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => 5, 'rater_token' => '短',
    ])[0] === 400);
    check('rate: 無効な Bearer トークンは 401', $ratingsApi->rate('nope', [
        'user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => 5,
    ])[0] === 401);

    // ログイン中（Bearer）評価: ユーザーID由来のキー。匿名トークンと別の評価者として扱われる
    [$status, $payload] = $ratingsApi->rate($token, [
        'user' => 'SakaYama', 'book_key' => 'book-1', 'stars' => 5, 'rater_token' => $anonToken,
    ]);
    check('rate: Bearer ありはユーザーID由来のキーで評価（件数 2・平均 (2+5)/2）', $status === 200
        && ($payload['rating']['count'] ?? null) === 2 && ($payload['rating']['avg'] ?? null) === 3.5);

    // 生のトークンは保存されない（rater_key は sha256 ハッシュ）
    check('rate: DB には匿名トークンの平文を含まない（sha256 ハッシュのみ）', (function () use ($db, $anonToken) {
        $rows = $db->pdo()->query('SELECT rater_key FROM ratings')->fetchAll(PDO::FETCH_COLUMN);
        if ($rows === []) {
            return false;
        }
        foreach ($rows as $key) {
            if (str_contains((string) $key, $anonToken)) {
                return false;
            }
        }
        return in_array(hash('sha256', 'machi-scrapbook-rating:anon:' . $anonToken), $rows, true);
    })());

    // 一覧レスポンスに平均・件数・自分の評価（Bearer と匿名トークン両方）
    [$status, $payload] = $booksApi->listPublic('SakaYama');
    $listed = $payload['books'][0] ?? [];
    check('books list: 評価の平均と件数を返す', $status === 200
        && ($listed['rating_avg'] ?? null) === 3.5 && ($listed['rating_count'] ?? null) === 2);
    check('books list: Bearer ありで自分の評価（my_rating）を含む',
        ($booksApi->listPublic('SakaYama', $token)[1]['books'][0]['my_rating'] ?? null) === 5);
    check('books list: rater_token ありでも自分の評価を含む（匿名）',
        ($booksApi->listPublic('SakaYama', null, $anonToken)[1]['books'][0]['my_rating'] ?? null) === 2);
    check('books list: 識別子なしでは my_rating は null、rating_avg/count は従来どおり',
        ($listed['my_rating'] ?? null) === null && ($listed['rating_count'] ?? null) === 2);
    check('books list: 評価0件の冊子は avg=null・count=0', (function () use ($booksApi) {
        $books = $booksApi->listPublic()[1]['books'] ?? [];
        foreach ($books as $b) {
            if ($b['book_key'] === 'book-2' && ($b['rating_avg'] !== null || $b['rating_count'] !== 0)) {
                return false;
            }
        }
        return true;
    })());

    /* 7. 手動追加施設（osmid 'local/<UUID>'）----------------------------- */
    // sync: 手動追加施設の creates を受け付け、名前・座標・種別（tags）・メモが保存される
    [$status, $payload] = $syncApi->sync($token, [
        'books' => [['book_key' => 'book-local', 'name' => '手動追加の本']],
        'creates' => [
            ['book_key' => 'book-local', 'osmid' => 'local/8d3f2d54-0000-4000-8000-000000000001',
             'name' => '手作りのパン屋', 'memo' => '手作りドーナツ', 'rating' => 3,
             'tags' => ['amenity' => 'cafe', 'cuisine' => 'bakery'], 'latitude' => 35.1, 'longitude' => 136.9],
        ],
        'updates' => [],
        'deletes' => [],
    ]);
    check('sync: 手動追加施設の creates（local/<UUID>）を受け付ける', $status === 200
        && ($payload['created'][0]['osmid'] ?? null) === 'local/8d3f2d54-0000-4000-8000-000000000001');

    // guild 解決シナリオ用のデータ（uuid-a: 確定 / uuid-b: 競合 / uuid-c: 未確定 / uuid-fail: guild 無応答の冊子）
    $gBookId = (int) $db->upsertBook(1001, 'book-guild', ['name' => 'guildの本'])['id'];
    $db->upsertMemo($gBookId, 'local/uuid-a', ['name' => '手動追加A', 'latitude' => 35.5, 'longitude' => 136.5]);
    $cBookId = (int) $db->upsertBook(1001, 'book-conflict', ['name' => '競合の本'])['id'];
    $db->upsertMemo($cBookId, 'node/555', ['name' => '実在施設']);
    $db->upsertMemo($cBookId, 'local/uuid-b', ['name' => '手動追加B']);
    $db->upsertMemo($cBookId, 'local/uuid-c', ['name' => '手動追加C']);
    $fBookId = (int) $db->upsertBook(1001, 'book-fail', ['name' => '無応答の本'])['id'];
    $db->upsertMemo($fBookId, 'local/uuid-fail', ['name' => '手動追加D']);

    // guild 照会スタブ（MemosApi に注入。実 HTTP は叩かない）
    $guildCalls = [];
    $guildResolver = function (array $uuids) use (&$guildCalls): ?array {
        $guildCalls[] = $uuids;
        if (in_array('uuid-fail', $uuids, true)) {
            return null; // guild 無応答
        }
        $out = [];
        if (in_array('uuid-a', $uuids, true)) {
            $out[] = ['external_id' => 'uuid-a', 'osm_type' => 'node', 'osm_id' => '778899', 'version' => '1'];
        }
        if (in_array('uuid-b', $uuids, true)) {
            $out[] = ['external_id' => 'uuid-b', 'osm_type' => 'node', 'osm_id' => '555', 'version' => '1'];
        }
        // uuid-c は mappings に含めない（未確定）
        return $out;
    };
    $resolveApi = new MemosApi($db, $guildResolver);

    // guild 確定済み: 公開取得で osmid が '<osm_type>/<osm_id>' に切り替わる（手動追加ではなくなる）
    [$status, $payload] = $resolveApi->listByBook('SakaYama', 'book-guild');
    $switched = $payload['memos'][0] ?? [];
    check('公開取得: guild 確定済みの手動追加は osmid が node/778899 に切替わる', $status === 200
        && ($switched['osmid'] ?? null) === 'node/778899' && ($switched['is_local'] ?? null) === false
        && ($switched['name'] ?? null) === '手動追加A' && ($switched['latitude'] ?? null) === 35.5
        && ($switched['book_key'] ?? null) === 'book-guild');
    check('guild 照会: 手動追加を含む冊子は UUID で一度だけ照会する', $guildCalls === [['uuid-a']]);
    check('切替後は通常施設として扱う（手動追加一覧に残らない・二重表示しない）',
        count($db->listLocalMemosByBook($gBookId)) === 0 && count($payload['memos'] ?? []) === 1);

    // 間引き: 前回確認から 24 時間以内なら再照会しない
    $resolveApi->listByBook('SakaYama', 'book-guild');
    check('guild 照会: 前回確認から 24 時間以内は再照会しない（間引き）', $guildCalls === [['uuid-a']]);

    // 競合保護: 付け替え先 osmid が同じ冊子にあれば切り替えない（手動追加のまま残る）
    [$status, $payload] = $resolveApi->listByBook('SakaYama', 'book-conflict');
    $conflictOsmids = array_column($payload['memos'] ?? [], 'osmid');
    sort($conflictOsmids);
    check('競合保護: 同冊子に node/555 があれば手動追加は切り替えない（local のまま・3件）',
        $status === 200 && $conflictOsmids === ['local/uuid-b', 'local/uuid-c', 'node/555']);

    // guild 無応答: 表示を止めず手動追加のまま返す（確認日時は更新され追いかけない）
    [$status, $payload] = $resolveApi->listByBook('SakaYama', 'book-fail');
    check('guild 無応答: 表示を止めず手動追加のまま返す（is_local=true）', $status === 200
        && ($payload['memos'][0]['osmid'] ?? null) === 'local/uuid-fail'
        && ($payload['memos'][0]['is_local'] ?? null) === true);
    $resolveApi->listByBook('SakaYama', 'book-fail');
    check('guild 無応答: 確認日時を更新して追いかけない（2回目は再照会しない）',
        count(array_filter($guildCalls, fn ($c) => in_array('uuid-fail', $c, true))) === 1);

    // 非公開冊子の手動追加は公開マップに出ない
    $privBookId = (int) $db->getBook(1001, 'private-book')['id'];
    $db->upsertMemo($privBookId, 'local/uuid-priv', ['name' => '非公開の手動追加']);
    check('非公開冊子: listByBook は引き続き 404', $memosApi->listByBook('SakaYama', 'private-book')[0] === 404);

    $callsBeforeOwner = count($guildCalls);
    [$status, $payload] = $resolveApi->listByOwner('SakaYama');
    $ownerOsmids = array_column($payload['memos'] ?? [], 'osmid');
    check('listByOwner: 公開冊子の未確定な手動追加は local/<UUID> のままで返る', $status === 200
        && in_array('local/uuid-c', $ownerOsmids, true));
    check('listByOwner: 非公開冊子の手動追加は出ない', !in_array('local/uuid-priv', $ownerOsmids, true));
    $newCalls = array_slice($guildCalls, $callsBeforeOwner);
    check('listByOwner: 確認済みの冊子は再照会しない（未確認の book-local のみ照会）',
        count($newCalls) === 1 && in_array('8d3f2d54-0000-4000-8000-000000000001', $newCalls[0], true));

    // 同期の取得側: 手動追加も同じ形で含まれる（is_local フラグ付き）
    [$status, $payload] = $memosApi->mine($token);
    $mineLocal = array_values(array_filter($payload['memos'] ?? [], fn ($m) => ($m['is_local'] ?? false) === true));
    check('同期の取得側: 手動追加も local/<UUID> の形で含まれる（is_local=true・非公開冊子も復元のため含む）', $status === 200
        && count($mineLocal) === 5
        && ($mineLocal[0]['book_key'] ?? null) === 'book-local');

    // 同期件数の数え方: 冊子一覧の memo_count は手動追加を含む
    [$status, $payload] = $booksApi->listPublic('SakaYama');
    $counts = [];
    foreach ($payload['books'] ?? [] as $b) {
        $counts[$b['book_key']] = $b['memo_count'];
    }
    check('同期件数: memo_count は手動追加も含む（book-guild=1 / book-conflict=3 / book-local=1）',
        ($counts['book-guild'] ?? null) === 1 && ($counts['book-conflict'] ?? null) === 3
        && ($counts['book-local'] ?? null) === 1);

    // guild 応答の検証（フロントエンド guildApi.js と同じルール・純粋関数として固定）
    $valid = GuildResolveClient::validateMappings([
        ['external_id' => 'a', 'osm_type' => 'node', 'osm_id' => '123', 'version' => '1'],  // 妥当
        ['external_id' => 'b', 'osm_type' => 'local', 'osm_id' => '123', 'version' => '1'], // 不正な osm_type
        ['external_id' => 'c', 'osm_type' => 'way', 'osm_id' => '012', 'version' => '1'],   // osm_id 先頭0
        ['external_id' => 'd', 'osm_type' => 'way', 'osm_id' => '0', 'version' => '1'],     // osm_id 0
        ['external_id' => 'e', 'osm_type' => 'way', 'osm_id' => '456', 'version' => 'abc'], // 不正な version
        ['external_id' => 'f', 'osm_type' => 'way', 'osm_id' => '789', 'version' => '2'],   // 要求集合にない
    ], ['a' => true, 'b' => true, 'c' => true, 'd' => true, 'e' => true]);
    check('guild 応答検証: 妥当な1件だけ残り正しく整形される',
        count($valid) === 1 && $valid[0] === ['external_id' => 'a', 'osm_type' => 'node', 'osm_id' => '123', 'version' => '1']);
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);
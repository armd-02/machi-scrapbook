<?php
/**
 * 管理 API（server/api/admin.php）のスモークテスト。
 *
 * 一時 DB＋スタブ（guild 照会の差し替え）で自己完結する。
 * 実 HTTP を経由させず、AdminApi のハンドラを直接呼び出して検証する。
 *
 * 実行: php -n server/tests/admin_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

define('SCRAPBOOK_API_SMOKE', true); // api/*.php の実 HTTP 実行ブロックをスキップさせる

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/ScrapbookDb.php';
require $serverDir . '/lib/HttpUtil.php';
require $serverDir . '/api/admin.php';
require $serverDir . '/api/sync.php';

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook_admin_smoke_');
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

function idsOf(array $rows, string $key = 'osm_id'): array
{
    return array_column($rows, $key);
}

try {
    $db = new ScrapbookDb($dbPath);

    /* 環境変数由来の管理者: 1001（常に管理者） */
    putenv('SCRAPBOOK_ADMIN_OSM_IDS=1001, 2001 ,');

    $db->upsertUser(1001, 'K_Sakanoshita');   // 環境変数由来の管理者
    $db->upsertUser(2001, 'EnvAdminNoName');  // 環境変数由来・users テーブルあり
    $db->upsertUser(3001, 'RegularUser');     // 一般ユーザー
    $db->upsertUser(3002, 'NewAdmin');        // テーブル由来で追加するユーザー
    $db->upsertUser(3003, 'AnotherUser');     // テーブル由来で追加するユーザー

    $envToken = $db->createAuthToken(1001);
    $regularToken = $db->createAuthToken(3001);
    $badToken = str_repeat('0', 64);

    $api = new AdminApi($db);

    /* 1. 認証・管理者判定 ------------------------------------------------ */
    [$status, $payload] = $api->me(null);
    check('me: トークンなしは 401', $status === 401);
    [$status, $payload] = $api->me($badToken);
    check('me: 無効トークンは 401', $status === 401);
    [$status, $payload] = $api->me($envToken);
    check('me: 環境変数由来の管理者は is_admin=true', $status === 200
        && ($payload['is_admin'] ?? null) === true && ($payload['osm_id'] ?? null) === 1001);
    [$status, $payload] = $api->me($regularToken);
    check('me: 非管理者は 200 で is_admin=false', $status === 200
        && ($payload['is_admin'] ?? null) === false);

    /* 非管理者・無認証は全アクションで拒否される */
    foreach (['stats', 'guild'] as $action) {
        [$status] = $api->{$action}(null);
        check("{$action}: トークンなしは 401", $status === 401);
        [$status, $payload] = $api->{$action}($regularToken);
        check("{$action}: 非管理者は 403", $status === 403 && isset($payload['error']));
    }
    [$status] = $api->listAdmins($regularToken);
    check('admins GET: 非管理者は 403', $status === 403);
    [$status] = $api->addAdmin($regularToken, ['osm_id' => 9999]);
    check('admins POST: 非管理者は 403', $status === 403);
    [$status] = $api->deleteAdmin($regularToken, 3002);
    check('admins DELETE: 非管理者は 403', $status === 403);

    /* 2. 管理者一覧（env / table の区別） --------------------------------- */
    [$status, $payload] = $api->listAdmins($envToken);
    check('admins GET: 環境変数由来が一覧に出る', $status === 200
        && in_array(1001, idsOf($payload['admins']), true)
        && in_array(2001, idsOf($payload['admins']), true));
    $env1001 = null;
    foreach ($payload['admins'] as $entry) {
        if ($entry['osm_id'] === 1001) {
            $env1001 = $entry;
        }
    }
    check('admins GET: 環境変数由来は source=env で users の表示名',
        ($env1001['source'] ?? null) === 'env' && ($env1001['display_name'] ?? null) === 'K_Sakanoshita');

    /* 3. 管理者の追加（冪等）と削除 -------------------------------------- */
    [$status, $payload] = $api->addAdmin($envToken, ['osm_id' => 3002]);
    check('admins POST: テーブル由来で追加できる', $status === 200
        && in_array(3002, idsOf($payload['admins']), true));
    $added3002 = null;
    foreach ($payload['admins'] as $entry) {
        if ($entry['osm_id'] === 3002) {
            $added3002 = $entry;
        }
    }
    check('admins POST: 表示名は users テーブルから補完され source=table',
        ($added3002['source'] ?? null) === 'table' && ($added3002['display_name'] ?? null) === 'NewAdmin'
        && ($added3002['added_by_osm_id'] ?? null) === 1001);
    [$status, $payload] = $api->addAdmin($envToken, ['osm_id' => 3002, 'display_name' => '改めた名前']);
    check('admins POST: 既存の再追加は冪等に成功して表示名を更新', $status === 200
        && in_array(3002, idsOf($payload['admins']), true));
    [$status] = $api->addAdmin($envToken, ['osm_id' => 'abc']);
    check('admins POST: 不正な osm_id は 400', $status === 400);
    [$status] = $api->addAdmin($envToken, []);
    check('admins POST: osm_id 無しは 400', $status === 400);

    [$status, $payload] = $api->deleteAdmin($envToken, 3002);
    check('admins DELETE: テーブル由来を削除できる', $status === 200
        && !in_array(3002, idsOf($payload['admins']), true));
    [$status] = $api->deleteAdmin($envToken, 3002);
    check('admins DELETE: 存在しない管理者は 404', $status === 404);
    [$status, $payload] = $api->deleteAdmin($envToken, 1001);
    check('admins DELETE: 環境変数由来は削除不可（エラー）', $status === 400 && isset($payload['error']));

    /* 4. stats（集計の形） ------------------------------------------------ */
    // 冊子: 公開1・非公開1・削除済み1（集計に入らない）
    $bookA = $db->upsertBook(1001, 'book-a', ['name' => '大阪の冊子', 'is_public' => true]);
    $bookB = $db->upsertBook(3001, 'book-b', ['name' => '非公開の冊子', 'is_public' => false]);
    $bookC = $db->upsertBook(3001, 'book-c', ['name' => '削除した冊子']);
    $db->softDeleteBook(3001, 'book-c');

    // メモ: cafe タグ（座標なし）・shop コンビニ（座標あり）・分類不能タグ・local 施設
    $db->upsertMemo((int) $bookA['id'], 'node/1', ['name' => 'カフェA', 'tags_json' => json_encode(['amenity' => 'cafe'])]);
    $db->upsertMemo((int) $bookA['id'], 'node/2', ['name' => '分類不能メモ', 'tags_json' => json_encode(['amenity' => 'bench'])]);
    $memoDel = $db->upsertMemo((int) $bookB['id'], 'node/3', ['name' => '削除メモ', 'tags_json' => json_encode(['amenity' => 'cafe'])]);
    $db->softDeleteMemo((int) $memoDel['id']);
    $db->upsertMemo((int) $bookB['id'], 'local/550e8400-e29b-41d4-a716-446655440000', ['name' => '手動追加の施設']);
    $db->upsertMemo((int) $bookB['id'], 'node/4', ['name' => '住所なし']);

    [$status, $payload] = $api->stats($envToken);
    check('stats: 200', $status === 200);
    check('stats: 冊子は公開/非公開の内訳（削除済みは数えない）',
        $payload['totals']['books'] === ['total' => 2, 'public' => 1, 'private' => 1]);
    check('stats: 施設カード数（削除済みは数えない）',
        ($payload['totals']['memos'] ?? null) === 4);
    check('stats: ユーザー数', ($payload['totals']['users'] ?? null) === 5);
    $users = $payload['users'] ?? [];
    check('stats: ユーザー別の形（display_name/book_count/memo_count）',
        isset($users[0]['display_name'], $users[0]['book_count'], $users[0]['memo_count']));
    check('stats: ユーザーは件数の多い順',
        ($users[0]['display_name'] ?? null) === 'K_Sakanoshita'
        && ($users[0]['book_count'] ?? null) === 1
        && ($users[0]['memo_count'] ?? null) === 2);
    $cats = $payload['categories'] ?? [];
    $catIds = idsOf($cats, 'id');
    check('stats: 施設種別は taxonomy 由来のラベル付き',
        in_array('cafe', $catIds, true) && in_array('other', $catIds, true));
    $cafe = null;
    $other = null;
    foreach ($cats as $c) {
        if ($c['id'] === 'cafe') { $cafe = $c; }
        if ($c['id'] === 'other') { $other = $c; }
    }
    check('stats: cafe は1件（削除済み・local は数えない）', ($cafe['count'] ?? null) === 1 && ($cafe['label'] ?? null) === 'カフェ');
    check('stats: 判定不能はその他（ベンチ1件＋タグなしの local 1件＋タグなしの node/4）',
        ($other['count'] ?? null) === 3);
    $prefs = $payload['prefectures'] ?? [];
    $unknown = null;
    foreach ($prefs as $p) {
        if ($p['prefecture'] === '不明') { $unknown = $p; }
    }
    check('stats: 座標なしは都道府県「不明」', ($unknown['count'] ?? null) === 4);

    /* 座標からの都道府県判定（実データの自治体 bbox を使う） */
    $municipalities = json_decode(
        (string) file_get_contents($serverDir . '/../public/data/municipalities.json'),
        true
    );
    $sample = null;
    foreach ($municipalities['municipalities'] as $m) {
        if (!empty($m['bbox']) && is_string($m['prefecture'])) {
            $sample = $m;
            break;
        }
    }
    $prefName = $sample['prefecture'];
    $lat = ($sample['bbox']['south'] + $sample['bbox']['north']) / 2;
    $lon = ($sample['bbox']['west'] + $sample['bbox']['east']) / 2;
    $db->upsertMemo((int) $bookA['id'], 'node/5', ['name' => '座標あり', 'latitude' => $lat, 'longitude' => $lon]);
    [$status, $payload] = $api->stats($envToken);
    $prefs = $payload['prefectures'];
    $found = null;
    foreach ($prefs as $p) {
        if ($p['prefecture'] === $prefName) { $found = $p; }
    }
    check('stats: 座標から都道府県を判定できる', ($found['count'] ?? 0) >= 1);

    /* 5. guild（local 施設の一覧・未解決絞り込み） ------------------------ */
    $guildUuid = '550e8400-e29b-41d4-a716-446655440000';

    // 解決不可（guild 無応答）: 全て未解決
    $stubNone = new AdminApi($db, static fn (array $uuids): ?array => null);
    [$status, $payload] = $stubNone->guild($envToken);
    check('guild: guild 無応答なら guild_check=unavailable で全件未解決',
        $status === 200 && ($payload['guild_check'] ?? null) === 'unavailable'
        && count($payload['facilities']) === 1
        && ($payload['facilities'][0]['resolved'] ?? null) === false
        && ($payload['facilities'][0]['name'] ?? null) === '手動追加の施設'
        && ($payload['facilities'][0]['book_name'] ?? null) === '非公開の冊子'
        && ($payload['facilities'][0]['owner_display_name'] ?? null) === 'RegularUser'
        && isset($payload['facilities'][0]['created_at'])
        && count($payload['unresolved']) === 1);

    // 解決済み: resolved_osm_id が入り unresolved から外れる
    $stubOk = new AdminApi($db, static fn (array $uuids): ?array => [
        ['external_id' => $guildUuid, 'osm_type' => 'node', 'osm_id' => '123456', 'version' => '1'],
    ]);
    [$status, $payload] = $stubOk->guild($envToken);
    check('guild: 解決済みは resolved と resolved_osm_id', $status === 200
        && ($payload['guild_check'] ?? null) === 'ok'
        && ($payload['facilities'][0]['resolved'] ?? null) === true
        && ($payload['facilities'][0]['resolved_osm_id'] ?? null) === 'node/123456'
        && count($payload['unresolved']) === 0);
    [$status, $payload] = $stubOk->guild($envToken, true);
    check('guild: unresolved=1 で未解決絞り込み（0件）', $status === 200 && count($payload['facilities']) === 0);

    [$status] = $api->guild($regularToken);
    check('guild: 非管理者は 403', $status === 403);

    /* ユーザー一覧（運用状況の対象セレクト用） */
    check('users: 非管理者は 403', $api->users($regularToken)[0] === 403);
    [$status, $payload] = $api->users($envToken);
    $userList = $payload['users'] ?? [];
    check('users: 全ユーザーを osm_id・表示名で返す',
        $status === 200 && count($userList) === 5
        && count(array_filter($userList, static fn ($u) => isset($u['osm_id'], $u['display_name'])
            && is_int($u['osm_id']) && is_string($u['display_name']))) === 5);
    $names = array_column($userList, 'display_name');
    $sortedNames = $names;
    sort($sortedNames);
    check('users: 表示名の昇順', $names === $sortedNames);

    /* 運用状況と施設カードの修整 */
    $sync = new SyncApi($db);
    $sync->sync($regularToken, []);
    [$status] = $sync->sync($regularToken, [
        'books' => [['book_key' => 'rollback-test']],
        'creates' => [['book_key' => 'rollback-test']],
    ]);
    check('sync: 失敗したバッチの途中書き込みを戻す',
        $status === 400 && $db->getBook(3001, 'rollback-test') === null);
    $sync->sync($envToken, []);

    $faulty = $db->upsertMemo((int) $bookA['id'], 'node/501', [
        'name' => '修整対象', 'rating' => 6, 'latitude' => 100, 'longitude' => 135,
    ]);
    $memoId = (int) $faulty['id'];
    check('operations: 非管理者は 403', $api->operations($regularToken, null)[0] === 403);
    check('operations: 不正なユーザー指定は 400', $api->operations($envToken, ['3001'])[0] === 400);
    [$status, $report] = $api->operations($envToken, '3001');
    check('operations: ユーザーの同期失敗と成功を新しい順に返す',
        $status === 200 && array_column($report['activity'], 'status') === [400, 200]
        && $report['activity'][0]['detail'] === 'creates の osmid は必須です');
    foreach (['weeks', 'months'] as $period) {
        check("operations: $period の今期集計",
            $report[$period][0]['total'] === 2
            && $report[$period][0]['failed'] === 1 && $report[$period][0]['active_users'] === 1
            && $report[$period][1]['total'] === 0);
    }
    [$status, $report] = $api->operations($envToken, null);
    check('operations: 異常な座標と評価を検出',
        $status === 200 && $report['issues'][0]['id'] === $memoId
        && $report['issues'][0]['bad_coordinates'] === 1 && $report['issues'][0]['bad_rating'] === 1);
    $repair = ['memo_id' => $memoId, 'issue' => 'coordinates'];
    check('repair: 非管理者は 403', $api->repair($regularToken, $repair)[0] === 403);
    check('repair: 座標の修整に成功', $api->repair($envToken, $repair)[0] === 200);
    check('repair: 修整済みは再変更しない', $api->repair($envToken, $repair)[0] === 409);
    $audit = $db->pdo()->query('SELECT * FROM admin_repairs')->fetch();
    check('repair: 管理者 ID と修整前の値を記録',
        $audit['admin_osm_id'] === 1001 && json_decode($audit['previous_values'], true) === [
            'latitude' => '100.0', 'longitude' => '135.0',
        ]);
    $report = $api->operations($envToken, null)[1];
    check('repair: 評価とカード名を保持',
        $report['issues'][0]['bad_coordinates'] === 0 && $report['issues'][0]['rating'] === '6'
        && $report['issues'][0]['name'] === '修整対象');
    check('repair: 異常な評価を取り除く',
        $api->repair($envToken, ['memo_id' => $memoId, 'issue' => 'rating'])[0] === 200
        && $api->operations($envToken, null)[1]['issues'] === []);

    /* 6. 最後の1人は削除できない ------------------------------------------ */
    // 環境変数を外し、テーブル管理者1人の状態にする。
    // そのとき管理操作できるのはその1人だけなので、自分のトークンで操作する。
    putenv('SCRAPBOOK_ADMIN_OSM_IDS=');
    $db->addAdmin(3003, 'AnotherUser', 1001);
    $admin3003Token = $db->createAuthToken(3003);
    $apiNoEnv = new AdminApi($db);
    [$status, $payload] = $apiNoEnv->deleteAdmin($admin3003Token, 3003);
    check('admins DELETE: 最後の1人は削除不可（エラー）', $status === 400 && isset($payload['error']));
    [$status, $payload] = $apiNoEnv->listAdmins($admin3003Token);
    check('admins GET: 環境変数を外すとテーブル由来のみ', $status === 200
        && idsOf($payload['admins']) === [3003]
        && ($payload['admins'][0]['source'] ?? null) === 'table');
    putenv('SCRAPBOOK_ADMIN_OSM_IDS=1001, 2001 ,');

    /* 環境変数解析の単体確認 */
    check('envAdminIds: カンマ区切り・空白除去・重複除外',
        AdminApi::envAdminIds() === [1001, 2001]);
    putenv('SCRAPBOOK_ADMIN_OSM_IDS=abc, 7,, x');
    check('envAdminIds: 不正な要素は無視', AdminApi::envAdminIds() === [7]);
    putenv('SCRAPBOOK_ADMIN_OSM_IDS');
    check('envAdminIds: 未設定は空配列', AdminApi::envAdminIds() === []);
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);
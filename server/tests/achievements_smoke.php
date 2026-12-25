<?php
/**
 * 実績 API（achievements）のスモークテスト。
 *
 * 一時 DB＋モック OSM 応答（AuthApi の差し替え）で自己完結する。
 * 実 HTTP を経由させず、AchievementsApi のハンドラを直接呼び出して検証する。
 *
 * 実行（pdo_sqlite が必要。battle1 の PHP には無いため Docker で実行する）:
 *   docker run --rm -v <repo>:/app -w /app php:8.4-cli php -n server/tests/achievements_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

define('SCRAPBOOK_API_SMOKE', true); // api/*.php の実 HTTP 実行ブロックをスキップさせる

$serverDir = dirname(__DIR__);
require $serverDir . '/lib/ScrapbookDb.php';
require $serverDir . '/lib/HttpUtil.php';
require $serverDir . '/api/auth.php';
require $serverDir . '/api/achievements.php';

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook_ach_smoke_');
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
    $api = new AchievementsApi($db);

    // モック OSM 応答でログインしトークンを得る
    $exchangeToken = fn (string $code, string $v, string $r): ?string => $code === 'good-code' ? 'mock-access-token' : null;
    $fetchUserDetails = fn (string $t): ?array => $t === 'mock-access-token' ? [1001, 'SakaYama'] : null;
    [$status, $payload] = $authApi->login(
        ['code' => 'good-code', 'code_verifier' => 'v', 'redirect_uri' => 'https://example.net/cb'],
        $exchangeToken,
        $fetchUserDetails
    );
    check('login: 200 でトークン発行', $status === 200 && isset($payload['token']));
    $token = (string) $payload['token'];

    // 別のユーザー（他人）も用意する
    $db->upsertUser(2002, 'OtherUser');
    $otherToken = $db->createAuthToken(2002);

    /* 1. 未認証は 401 ---------------------------------------------------- */
    check('list: トークンなしは 401', $api->list(null)[0] === 401);
    check('list: 無効トークンは 401', $api->list('nope')[0] === 401);
    check('record: トークンなしは 401', $api->record(null, ['achievements' => []])[0] === 401);
    check('record: 無効トークンは 401', $api->record('nope', ['achievements' => []])[0] === 401);

    /* 2. GET（空） ------------------------------------------------------- */
    [$status, $payload] = $api->list($token);
    check('list: 実績なしは空の achievements', $status === 200 && ($payload['achievements'] ?? null) === []);

    /* 3. POST（正常な追加） ---------------------------------------------- */
    [$status, $payload] = $api->record($token, ['achievements' => [
        'first-memo' => ['unlockedAt' => '2026-12-01T00:00:00Z'],
        'first-memo-in-釧路市' => ['unlockedAt' => '2026-12-02T12:34:56Z'],
    ]]);
    check('record: 固定IDと市町村動的IDを追加できる', $status === 200
        && ($payload['achievements']['first-memo']['unlockedAt'] ?? null) === '2026-12-01T00:00:00Z'
        && ($payload['achievements']['first-memo-in-釧路市']['unlockedAt'] ?? null) === '2026-12-02T12:34:56Z');

    // GET で同じ形が返る
    [$status, $payload] = $api->list($token);
    check('list: 追加後の GET が { [id]: { unlockedAt } } の形', $status === 200
        && ($payload['achievements']['first-memo']['unlockedAt'] ?? null) === '2026-12-01T00:00:00Z'
        && count($payload['achievements'] ?? []) === 2);

    /* 4. 既存は上書きしない（二度目の POST でも最初の値のまま） ------------ */
    [$status, $payload] = $api->record($token, ['achievements' => [
        'first-memo' => ['unlockedAt' => '2030-01-01T00:00:00Z'], // 既存 → 無視される
        'memo-10' => ['unlockedAt' => '2026-12-03T00:00:00Z'],    // 新規 → 追加される
    ]]);
    check('record: 既存の実績は上書きされない（最初の unlockedAt のまま）',
        $status === 200 && ($payload['achievements']['first-memo']['unlockedAt'] ?? null) === '2026-12-01T00:00:00Z'
        && ($payload['achievements']['memo-10']['unlockedAt'] ?? null) === '2026-12-03T00:00:00Z');

    /* 5. 不正なID・日付は無視（エラーにしない） -------------------------- */
    [$status, $payload] = $api->record($token, ['achievements' => [
        '' => ['unlockedAt' => '2026-12-01T00:00:00Z'],                 // 空ID
        str_repeat('a', 101) => ['unlockedAt' => '2026-12-01T00:00:00Z'], // 長すぎるID
        "bad\x00id" => ['unlockedAt' => '2026-12-01T00:00:00Z'],        // 制御文字入りID
        'bad-id' => ['unlockedAt' => 'not-a-date'],                     // 不正な日付
        'bad-id2' => ['unlockedAt' => '2026-13-99T00:00:00Z'],          // 範囲外の日付
        'bad-id3' => ['unlockedAt' => 12345],                           // 日付が文字列でない
        'bad-id4' => 'not-an-object',                                   // エントリがオブジェクトでない
        'good-id' => ['unlockedAt' => '2026-12-04T00:00:00+09:00'],     // 妥当（オフセット付き）
        'good-id2' => ['unlockedAt' => '2026-12-05'],                   // 妥当（日付のみ）
    ]]);
    check('record: 不正なID・日付は無視し妥当なものだけ追加される', $status === 200
        && ($payload['achievements']['good-id']['unlockedAt'] ?? null) === '2026-12-04T00:00:00+09:00'
        && ($payload['achievements']['good-id2']['unlockedAt'] ?? null) === '2026-12-05'
        && !isset($payload['achievements']['bad-id'], $payload['achievements']['bad-id2'],
            $payload['achievements']['bad-id3'], $payload['achievements']['bad-id4'])
        && count($payload['achievements'] ?? []) === 5);

    // achievements 自体がオブジェクトでない
    check('record: achievements 欠落は 400', $api->record($token, [])[0] === 400);
    check('record: achievements が配列は 400', $api->record($token, ['achievements' => 'x'])[0] === 400);

    /* 6. ユーザー分離（他人の実績は混ざらない） -------------------------- */
    [$status, $payload] = $api->record($otherToken, ['achievements' => [
        'first-memo' => ['unlockedAt' => '2026-12-20T00:00:00Z'],
    ]]);
    check('record: 他人の実績は別ユーザーに保存される', $status === 200
        && ($payload['achievements']['first-memo']['unlockedAt'] ?? null) === '2026-12-20T00:00:00Z'
        && count($payload['achievements'] ?? []) === 1);
    [$status, $payload] = $api->list($token);
    check('list: 他人の追加で自分の実績は変わらない（5件のまま）', $status === 200
        && count($payload['achievements'] ?? []) === 5);

    /* 7. 検証関数の単体チェック ------------------------------------------ */
    check('isValidAchievementId: 妥当なIDは true',
        AchievementsApi::isValidAchievementId('first-memo')
        && AchievementsApi::isValidAchievementId('first-memo-in-釧路市')
        && AchievementsApi::isValidAchievementId('memo-100'));
    check('isValidAchievementId: 空・長すぎ・制御文字は false',
        !AchievementsApi::isValidAchievementId('')
        && !AchievementsApi::isValidAchievementId(str_repeat('x', 101))
        && !AchievementsApi::isValidAchievementId("a\x01b")
        && !AchievementsApi::isValidAchievementId('a b'));
    check('isValidUnlockedAt: ISO8601 は true',
        AchievementsApi::isValidUnlockedAt('2026-12-25T12:00:00Z')
        && AchievementsApi::isValidUnlockedAt('2026-12-25T21:00:00+09:00')
        && AchievementsApi::isValidUnlockedAt('2026-12-25')
        && AchievementsApi::isValidUnlockedAt('2026-12-25T12:00:00.123Z'));
    check('isValidUnlockedAt: 不正は false',
        !AchievementsApi::isValidUnlockedAt('')
        && !AchievementsApi::isValidUnlockedAt('昨日')
        && !AchievementsApi::isValidUnlockedAt('2026-13-01T00:00:00Z')
        && !AchievementsApi::isValidUnlockedAt(123)
        && !AchievementsApi::isValidUnlockedAt(null));

    /* 8. DB 層: INSERT OR IGNORE の直接確認 ------------------------------ */
    $db->addAchievementsIfAbsent(1001, ['first-memo' => '2020-01-01T00:00:00Z']); // 既存 → 何もしない
    $rows = $db->pdo()->query('SELECT unlocked_at FROM achievements WHERE user_id = 1001 AND achievement_id = \'first-memo\'')->fetchAll(PDO::FETCH_COLUMN);
    check('addAchievementsIfAbsent: 既存行を変更しない', count($rows) === 1 && $rows[0] === '2026-12-01T00:00:00Z');
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);

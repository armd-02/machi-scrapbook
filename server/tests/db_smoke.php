<?php
/**
 * ScrapbookDb（SQLite DB 層）のスモークテスト。
 *
 * 一時ファイル DB に対して自己完結で検証する（ネットワーク・既存データ非依存）。
 *
 * 実行: php -n server/tests/db_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

require dirname(__DIR__) . '/lib/ScrapbookDb.php';

$dbPath = tempnam(sys_get_temp_dir(), 'scrapbook_smoke_');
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

    /* 1. ユーザー upsert と表示名検索 ------------------------------------ */
    $user = $db->upsertUser(111, 'TestUser');
    check('upsertUser: 新規作成で osm_id/display_name',
        (int) $user['osm_id'] === 111 && $user['display_name'] === 'TestUser');
    check('upsertUser: created_at が ISO8601（UTC Z 付き）',
        (bool) preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/', (string) $user['created_at']));

    $user2 = $db->upsertUser(111, 'RenamedUser');
    check('upsertUser: 同一 osm_id で表示名と updated_at が更新（行は増えない）',
        $user2['display_name'] === 'RenamedUser'
        && $user2['created_at'] === $user['created_at']
        && (int) $db->pdo()->query('SELECT COUNT(*) FROM users')->fetchColumn() === 1);

    check('findUserByDisplayName: 大文字小文字を区別しない',
        ($db->findUserByDisplayName('renameduser')['osm_id'] ?? null) === 111
        && ($db->findUserByDisplayName('RENAMEDUSER')['osm_id'] ?? null) === 111);
    check('findUserByDisplayName: 存在しない表示名は null',
        $db->findUserByDisplayName('Nobody') === null);

    /* 2. 冊子 upsert（部分更新） ----------------------------------------- */
    $book = $db->upsertBook(111, 'book-1', ['name' => 'まちの本', 'description' => '説明文A']);
    check('upsertBook: 新規作成で既定値・指定値',
        $book['name'] === 'まちの本' && $book['description'] === '説明文A' && (int) $book['is_public'] === 1);

    $book = $db->upsertBook(111, 'book-1', ['name' => ' altered name']);
    check('upsertBook: 部分更新で description が保持される',
        $book['name'] === ' altered name' && $book['description'] === '説明文A');

    $book = $db->upsertBook(111, 'book-1', ['is_public' => 0]);
    check('upsertBook: is_public の更新', (int) $book['is_public'] === 0
        && $book['name'] === ' altered name' && $book['description'] === '説明文A');

    $db->upsertBook(111, 'book-1', ['is_public' => 1]); // 以降は公開に戻す
    $db->upsertUser(222, 'OtherUser'); // 非公開冊子の所有者
    $db->upsertBook(222, 'book-x', ['name' => '非公開の本', 'is_public' => 0]);

    check('getBook: 見つかる / 見つからない',
        $db->getBook(111, 'book-1') !== null && $db->getBook(111, 'no-such') === null);

    /* 3. メモ upsert と一意制約 ------------------------------------------- */
    $bookId = (int) $db->getBook(111, 'book-1')['id'];
    $memo = $db->upsertMemo($bookId, 'node/1001', ['name' => 'カフェA', 'memo' => 'メモ1', 'rating' => 4]);
    check('upsertMemo: 新規作成',
        (int) $memo['id'] > 0 && $memo['osmid'] === 'node/1001'
        && $memo['name'] === 'カフェA' && $memo['memo'] === 'メモ1' && (int) $memo['rating'] === 4
        && $memo['deleted_at'] === null);

    $memo = $db->upsertMemo($bookId, 'node/1001', ['memo' => 'メモ1b']);
    check('upsertMemo: 同一 (book_id, osmid) は更新で 1 行（一意制約）',
        (int) $memo['id'] > 0
        && $memo['memo'] === 'メモ1b' && $memo['name'] === 'カフェA'
        && (int) $db->pdo()->query('SELECT COUNT(*) FROM memos')->fetchColumn() === 1);

    $db->upsertMemo($bookId, 'node/1002', ['name' => '店B']);
    $db->upsertMemo($bookId, 'node/1003', ['name' => '店C', 'latitude' => 35.68, 'longitude' => 139.757]);

    /* 4. 論理削除と再登録での復活 ---------------------------------------- */
    $toDelete = $db->upsertMemo($bookId, 'node/1002', []);
    check('softDeleteMemo: 削除成功で true', $db->softDeleteMemo((int) $toDelete['id']) === true);
    check('softDeleteMemo: 再削除は false', $db->softDeleteMemo((int) $toDelete['id']) === false);
    check('listMemosByBook: 既定は削除済み除外, includeDeleted で含む',
        count($db->listMemosByBook($bookId)) === 2
        && count($db->listMemosByBook($bookId, true)) === 3);

    $revived = $db->upsertMemo($bookId, 'node/1002', ['memo' => '復活']);
    check('upsertMemo: 削除済み osmid の再登録で deleted_at が NULL に戻る・復活行が返る',
        (int) $revived['id'] === (int) $toDelete['id']
        && $revived['deleted_at'] === null && $revived['memo'] === '復活');
    check('upsertMemo: 復活後は listMemosByBook 既定に含まれる',
        count($db->listMemosByBook($bookId)) === 3);

    /* 5. listBooks（memo_count / owner_display_name / 公開フィルタ） ----- */
    $books = $db->listBooks();
    check('listBooks: 公開冊子のみ 1 件', count($books) === 1 && $books[0]['book_key'] === 'book-1');
    check('listBooks: memo_count が削除済みを除いた件数', (int) $books[0]['memo_count'] === 3);
    check('listBooks: owner_display_name が結合される', $books[0]['owner_display_name'] === 'RenamedUser');
    $allBooks = $db->listBooks(null, false);
    check('listBooks(publicOnly=false): 非公開を含む 2 件', count($allBooks) === 2);
    check('listBooks(所有者指定): 該当所有者の 1 件', count($db->listBooks(111)) === 1 && count($db->listBooks(999)) === 0);
    check('listBooks: updated_at 降順', (function () use ($db) {
        $rows = $db->listBooks(null, false);
        return $rows[0]['updated_at'] >= $rows[1]['updated_at'];
    })());

    /* 6. listMemosByOwner ------------------------------------------------- */
    $memos = $db->listMemosByOwner(111);
    check('listMemosByOwner: book_key/book_name が付与される',
        count($memos) === 3
        && $memos[0]['book_key'] === 'book-1' && $memos[0]['book_name'] === ' altered name');
    check('listMemosByOwner(publicOnly=false): 所有者の全公開/非公開（すべて公開冊子なので同数）',
        count($db->listMemosByOwner(111, false)) === 3);
    check('listMemosByOwner(includeDeleted=true): 削除済みを含む', (function () use ($db, $bookId) {
        $db->softDeleteMemo((int) $db->listMemosByBook($bookId, true)[0]['id']);
        try {
            $with = count($db->listMemosByOwner(111, true, true));
            $without = count($db->listMemosByOwner(111, true, false));
            return $with === $without + 1;
        } finally {
            // 復活させて後続チェックを安定的に保つ
            $db->upsertMemo($bookId, $db->listMemosByBook($bookId, true)[0]['osmid'], []);
        }
    })());

    /* 7. 評価（ratings） --------------------------------------------------- */
    $ratingBookId = (int) $db->upsertBook(111, 'rated-book', ['name' => '評価対象'])['id'];
    check('upsertRating: 新規登録後は getRating で取得できる', (function () use ($db, $ratingBookId) {
        $db->upsertRating($ratingBookId, 'rater-a', 4);
        return $db->getRating($ratingBookId, 'rater-a') === 4;
    })());
    check('upsertRating: 同一評価者の再評価は上書き（行は増えない）', (function () use ($db, $ratingBookId) {
        $db->upsertRating($ratingBookId, 'rater-a', 2);
        return $db->getRating($ratingBookId, 'rater-a') === 2
            && (int) $db->pdo()->query('SELECT COUNT(*) FROM ratings')->fetchColumn() === 1;
    })());
    check('getRating: 未評価の rater_key は null', $db->getRating($ratingBookId, 'rater-nobody') === null);
    check('ratingStats: 複数評価者の平均と件数（小数2桁）', (function () use ($db, $ratingBookId) {
        $db->upsertRating($ratingBookId, 'rater-b', 5);
        $db->upsertRating($ratingBookId, 'rater-c', 4);
        $stats = $db->ratingStats($ratingBookId);
        return $stats['count'] === 3 && abs($stats['avg'] - 3.67) < 0.001; // (2+5+4)/3 = 3.666...
    })());
    check('ratingStats: 評価0件の冊子は avg=null・count=0', (function () use ($db) {
        $emptyId = (int) $db->upsertBook(111, 'no-ratings', [])['id'];
        $stats = $db->ratingStats($emptyId);
        return $stats === ['avg' => null, 'count' => 0];
    })());
    check('stars の CHECK 制約: 0 や 6 は拒否される', (function () use ($db, $ratingBookId) {
        foreach ([0, 6] as $bad) {
            try {
                $db->pdo()->prepare('INSERT INTO ratings (book_id, rater_key, stars, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
                    ->execute([$ratingBookId, 'rater-x', $bad, 'now', 'now']);
                return false;
            } catch (PDOException) {
                // 期待どおり例外
            }
        }
        return true;
    })());
    check('listBooks: 評価の平均・件数・自分の評価を含む', (function () use ($db) {
        $db->upsertUser(3003, 'RaterUser');
        $book = $db->upsertBook(3003, 'public-rated', ['name' => '公開']);
        $db->upsertRating((int) $book['id'], 'rater-a', 5);
        $db->upsertRating((int) $book['id'], 'me', 3);
        $rows = $db->listBooks(null, true, 'me');
        $row = null;
        foreach ($rows as $r) {
            if ($r['book_key'] === 'public-rated') {
                $row = $r;
            }
        }
        return $row !== null && (float) $row['rating_avg'] === 4.0 // (5+3)/2
            && (int) $row['rating_count'] === 2 && (int) $row['my_rating'] === 3;
    })());
    check('listBooks: raterKey 無しでは my_rating は null（avg/count は従来どおり）', (function () use ($db) {
        $rows = $db->listBooks(3003, true);
        foreach ($rows as $r) {
            if ($r['book_key'] === 'public-rated' && $r['my_rating'] !== null) {
                return false;
            }
        }
        return true;
    })());

    /* 8. 認証トークン ----------------------------------------------------- */
    $token = $db->createAuthToken(111);
    check('createAuthToken: 64桁hexの平文トークン', (bool) preg_match('/^[0-9a-f]{64}$/', $token));
    $row = $db->pdo()->query('SELECT token_hash FROM auth_tokens')->fetch();
    check('createAuthToken: DB には sha256 ハッシュのみ保存（平文を含まない）',
        $row !== false && $row['token_hash'] === hash('sha256', $token) && !str_contains(serialize($row), $token));

    $verified = $db->verifyAuthToken($token);
    check('verifyAuthToken: 有効なトークンは users 行を返す',
        is_array($verified) && (int) $verified['osm_id'] === 111 && $verified['display_name'] === 'RenamedUser');
    check('verifyAuthToken: 不明なトークンは null', $db->verifyAuthToken(str_repeat('0', 64)) === null);

    $expiredToken = $db->createAuthToken(111, -10);
    check('verifyAuthToken: 期限切れトークンは null', $db->verifyAuthToken($expiredToken) === null);

    /* 9. guild 紐付け解決の土台（手動追加施設） ------------------------ */
    $gBookId = (int) $db->upsertBook(111, 'guild-book', ['name' => 'guild用冊子'])['id'];
    $guildBook = $db->getBook(111, 'guild-book');
    check('books: guild_checked_at 列が存在し初期値は NULL',
        is_array($guildBook) && array_key_exists('guild_checked_at', $guildBook) && $guildBook['guild_checked_at'] === null);

    $db->upsertMemo($gBookId, 'node/4242', ['name' => '通常施設']);
    $localA = $db->upsertMemo($gBookId, 'local/uuid-a', ['name' => '手動追加A', 'latitude' => 35.0, 'longitude' => 136.0]);
    $localB = $db->upsertMemo($gBookId, 'local/uuid-b', ['name' => '手動追加B']);
    $locals = $db->listLocalMemosByBook($gBookId);
    check('listLocalMemosByBook: local/... のメモのみ（通常施設を含まない・id 順）',
        count($locals) === 2 && $locals[0]['osmid'] === 'local/uuid-a' && $locals[1]['osmid'] === 'local/uuid-b');
    $db->softDeleteMemo((int) $localB['id']);
    check('listLocalMemosByBook: 削除済みを含めない',
        count($db->listLocalMemosByBook($gBookId)) === 1 && $db->listLocalMemosByBook($gBookId)[0]['osmid'] === 'local/uuid-a');

    check('switchMemoOsmid: 競合がなければ local/uuid-a → node/7788 に切替わる',
        $db->switchMemoOsmid((int) $localA['id'], 'local/uuid-a', 'node/7788'));
    check('switchMemoOsmid: 切替は置換（行は増えず同一 id の osmid が変わる）', (function () use ($db, $gBookId, $localA) {
        $before = count($db->listMemosByBook($gBookId));
        $found = null;
        foreach ($db->listMemosByBook($gBookId, true) as $r) {
            if ((int) $r['id'] === (int) $localA['id']) {
                $found = $r;
            }
        }
        return count($db->listMemosByBook($gBookId)) === $before
            && is_array($found) && $found['osmid'] === 'node/7788';
    })());
    check('switchMemoOsmid: from が一致しない場合は切替えない',
        !$db->switchMemoOsmid((int) $localA['id'], 'local/uuid-a', 'node/1'));
    check('switchMemoOsmid: 存在しないメモは false', !$db->switchMemoOsmid(999999, 'local/x', 'node/1'));

    // 競合保護: 付け替え先 osmid のアクティブなメモが同じ冊子にあれば切り替えない
    $db->upsertMemo($gBookId, 'node/555', ['name' => '実在施設']);
    $localC = $db->upsertMemo($gBookId, 'local/uuid-c', ['name' => '手動追加C']);
    check('switchMemoOsmid: 同冊子に node/555 が存在するため競合保護で切替えない',
        !$db->switchMemoOsmid((int) $localC['id'], 'local/uuid-c', 'node/555')
        && $db->listMemosByBook($gBookId)[count($db->listMemosByBook($gBookId)) - 1]['osmid'] === 'local/uuid-c');
    $otherBookId = (int) $db->upsertBook(111, 'guild-book-2', ['name' => '別冊子'])['id'];
    $db->upsertMemo($otherBookId, 'node/666', ['name' => '別冊子の施設']);
    check('switchMemoOsmid: 別冊子に同じ osmid があっても切替える（競合は同冊子内のみ）',
        $db->switchMemoOsmid((int) $localC['id'], 'local/uuid-c', 'node/666'));
    check('listLocalMemosByBook: 切替後は手動追加ではなくなる（uuid-a/uuid-c とも通常施設扱い）',
        count($db->listLocalMemosByBook($gBookId)) === 0);

    $db->touchBookGuildCheckedAt($gBookId);
    check('touchBookGuildCheckedAt: ISO8601（UTC・Z）日時が入る',
        (bool) preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/',
            (string) $db->getBook(111, 'guild-book')['guild_checked_at']));
} finally {
    foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm'] as $f) {
        if (is_file($f)) {
            unlink($f);
        }
    }
}

echo $failures === 0 ? "ALL PASS\n" : "$failures FAILED\n";
exit($failures === 0 ? 0 : 1);
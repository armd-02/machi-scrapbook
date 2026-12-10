<?php
/**
 * CMM → SQLite 初期インポートのスモークテスト。
 *
 * ネットワークに依存しない: フィクスチャ JSON を一時ファイルに書き、インポートを
 * プロセス内で実行して検証する。
 *
 * 注意: このクローンは server/lib/ScrapbookDb.php がまだ実装されていないため、
 * 契約に沿った最小スタブ（upsert  semantics、一意制約、ファイル永続化）を
 * テスト側に用意している。実物の ScrapbookDb が lib/ に置かれたら、
 * import-from-cmm.php は実物を優先して読み込む（本スタブは使用されない）。
 *
 * 実行: php -n server/tests/import_smoke.php
 * 全項目 PASS で exit 0、1 件でも FAIL で exit 1。
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

if (!class_exists(ScrapbookDb::class)) {
    /**
     * ScrapbookDb の最小スタブ（契約: server/bin/import-from-cmm.php 参照）。
     *
     * - upsertUser: osm_id で一意
     * - upsertBook: (owner_osm_id, book_key) で一意
     * - upsertMemo: (book_id, osmid) で一意
     * - $fields は部分指定（渡されたキーのみ更新、既存の description 等は保持）
     * - $path が指定なら状態をそのファイル（JSON）に永続化し、実体間で共有する
     */
    class ScrapbookDb
    {
        public array $users = [];
        public array $books = [];
        public array $memos = [];
        private int $nextId = 0;

        public function __construct(private ?string $path = null)
        {
            if ($this->path !== null && is_file($this->path)) {
                $state = json_decode((string) file_get_contents($this->path), true);
                if (is_array($state)) {
                    $this->users = $state['users'] ?? [];
                    $this->books = $state['books'] ?? [];
                    $this->memos = $state['memos'] ?? [];
                    $this->nextId = (int) ($state['next_id'] ?? 0);
                }
            }
        }

        public function upsertUser(int $osmId, string $displayName): array
        {
            $row = $this->users[$osmId] ?? [
                'id' => ++$this->nextId,
                'osm_id' => $osmId,
                'display_name' => $displayName,
            ];
            $row['osm_id'] = $osmId;
            $row['display_name'] = $displayName;
            $this->users[$osmId] = $row;
            $this->persist();
            return $row;
        }

        public function upsertBook(int $ownerOsmId, string $bookKey, array $fields): array
        {
            $key = $ownerOsmId . '|' . $bookKey;
            $row = $this->books[$key] ?? [
                'id' => ++$this->nextId,
                'owner_osm_id' => $ownerOsmId,
                'book_key' => $bookKey,
                'name' => null,
                'description' => null,
                'is_public' => 0,
            ];
            $row['owner_osm_id'] = $ownerOsmId;
            $row['book_key'] = $bookKey;
            foreach ($fields as $fieldKey => $value) {
                $row[$fieldKey] = $value;
            }
            $this->books[$key] = $row;
            $this->persist();
            return $row;
        }

        public function upsertMemo(int $bookId, string $osmid, array $fields): array
        {
            $key = $bookId . '|' . $osmid;
            $row = $this->memos[$key] ?? [
                'id' => ++$this->nextId,
                'book_id' => $bookId,
                'osmid' => $osmid,
                'name' => null,
                'memo' => null,
                'rating' => null,
                'tags_json' => null,
                'latitude' => null,
                'longitude' => null,
            ];
            $row['book_id'] = $bookId;
            $row['osmid'] = $osmid;
            foreach ($fields as $fieldKey => $value) {
                $row[$fieldKey] = $value;
            }
            $this->memos[$key] = $row;
            $this->persist();
            return $row;
        }

        private function persist(): void
        {
            if ($this->path === null) {
                return;
            }
            file_put_contents($this->path, json_encode([
                'users' => $this->users,
                'books' => $this->books,
                'memos' => $this->memos,
                'next_id' => $this->nextId,
            ], JSON_UNESCAPED_UNICODE));
        }
    }
}

require __DIR__ . '/../bin/import-from-cmm.php';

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

$osmId = 1234;
$displayName = 'テストユーザー';
$dbPath = tempnam(sys_get_temp_dir(), 'import-smoke-') . '.sqlite';

// フィクスチャ: book_key あり2冊子、book_key なし1件、座標 null 1件、book も無い1件、
// tags あり/なし、rating あり/なし
$fixture = [
    [
        'id' => 1, 'osmid' => 'node/1001', 'name' => 'カフェ A',
        'book' => 'テスト冊子 A', 'book_key' => 'book-a',
        'memo' => 'メモ1', 'latitude' => 35.678, 'longitude' => 139.755,
        'tags' => '{"amenity":"cafe","internet_access":"wifi"}', 'rating' => '4',
        'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
        'updated_by_userid' => 1234, 'updated_by_osm_display_name' => 'テストユーザー',
    ],
    [
        'id' => 2, 'osmid' => 'node/1002', 'name' => 'カフェ B',
        'book' => 'テスト冊子 A', 'book_key' => 'book-a',
        'memo' => '', 'latitude' => 35.679, 'longitude' => 139.756,
        'tags' => '{}',
        'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
    ],
    [
        'id' => 3, 'osmid' => 'way/2001', 'name' => '店 B',
        'book' => 'テスト冊子 B', 'book_key' => 'book-b',
        'memo' => 'メモ3', 'latitude' => 35.680, 'longitude' => 139.757,
        'tags' => null,
        'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
    ],
    [
        'id' => 4, 'osmid' => 'node/1003', 'name' => '店 C',
        'book' => 'キーなしの冊子',
        'memo' => 'メモ4', 'latitude' => null, 'longitude' => null,
        'tags' => null,
        'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
    ],
    [
        'id' => 5, 'osmid' => 'node/1004', 'name' => '店 D',
        'book' => '',
        'memo' => 'メモ5', 'latitude' => 35.681, 'longitude' => 139.758,
        'tags' => '{}',
        'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
    ],
];
$fixtureFile = tempnam(sys_get_temp_dir(), 'import-smoke-') . '.json';
file_put_contents($fixtureFile, json_encode($fixture, JSON_UNESCAPED_UNICODE));

$argv = [
    'import-from-cmm.php',
    '--osm-id=' . $osmId,
    '--display-name=' . $displayName,
    '--source=' . $fixtureFile,
    '--db=' . $dbPath,
];

/* 1. 初回実行 ---------------------------------------------------------- */
ob_start();
$code = main($argv);
$output = (string) ob_get_clean();
check('初回実行は成功（exit 0）', $code === 0);
check('報告: 冊子数', str_contains($output, '冊子数: 4'));
check('報告: メモ数', str_contains($output, 'メモ数: 5'));

$db = new ScrapbookDb($dbPath);
check('ユーザーが作成された', $db->users === [$osmId => [
    'id' => 1, 'osm_id' => $osmId, 'display_name' => $displayName,
]]);

$sha1Key = substr(hash('sha1', 'キーなしの冊子'), 0, 12);
$bookKeys = array_map(fn ($b) => $b['book_key'], $db->books);
sort($bookKeys);
check('冊子数は 4（book-a / book-b / sha1 / default）', $bookKeys === ['book-a', 'book-b', $sha1Key, 'default']);
$bookA = $db->books['1234|book-a'] ?? [];
check('book-a: name と is_public', $bookA['name'] === 'テスト冊子 A' && $bookA['is_public'] === 1);
check('default 冊子: name が「デフォルト」', ($db->books['1234|default'] ?? ['name' => null])['name'] === 'デフォルト');

$memosByOsmid = [];
foreach ($db->memos as $m) {
    $memosByOsmid[$m['osmid']] = $m;
}
check('メモ数は 5', count($memosByOsmid) === 5);
$m = $memosByOsmid['node/1001'] ?? [];
check('node/1001: name/memo/rating(int)/tags_json/座標',
    $m['name'] === 'カフェ A' && $m['memo'] === 'メモ1' && $m['rating'] === 4
    && $m['tags_json'] === '{"amenity":"cafe","internet_access":"wifi"}'
    && $m['latitude'] === 35.678 && $m['longitude'] === 139.755
    && $m['book_id'] === ($db->books['1234|book-a'] ?? ['id' => -1])['id']);
$m = $memosByOsmid['node/1002'] ?? [];
check('node/1002: 空メモ・rating なし', $m['memo'] === '' && $m['rating'] === null && $m['tags_json'] === '{}');
$m = $memosByOsmid['way/2001'] ?? [];
check('way/2001: tags null は null、rating なし', $m['tags_json'] === null && $m['rating'] === null);
$m = $memosByOsmid['node/1003'] ?? [];
check('node/1003: 座標 null は null のまま', $m['latitude'] === null && $m['longitude'] === null);
check('node/1003: sha1 由来の book_key の冊子に入った',
    $m['book_id'] === ($db->books['1234|' . $sha1Key] ?? ['id' => -1])['id']);
$m = $memosByOsmid['node/1004'] ?? [];
check('node/1004: book なしは default 冊子に入った',
    $m['book_id'] === ($db->books['1234|default'] ?? ['id' => -1])['id']);

/* 2. 再実行（冪等性） -------------------------------------------------- */
$booksAfter1 = $db->books;
$memosAfter1 = $db->memos;
ob_start();
$code = main($argv);
ob_get_clean();
check('再実行は成功（exit 0）', $code === 0);
$db = new ScrapbookDb($dbPath);
check('再実行で冊子が増えない', count($db->books) === count($booksAfter1));
check('再実行でメモが増えない', count($db->memos) === count($memosAfter1));
check('再実行で行が変わらない（id も安定）', $db->books === $booksAfter1 && $db->memos === $memosAfter1);

/* 3. 既存の説明文を上書きしない ----------------------------------------- */
$dbPath2 = tempnam(sys_get_temp_dir(), 'import-smoke-') . '.sqlite';
$db2 = new ScrapbookDb($dbPath2);
$db2->upsertBook($osmId, 'book-a', ['name' => '事前設定名', 'description' => '事前設定の説明文']);

$argv2 = $argv;
$argv2[4] = '--db=' . $dbPath2;
ob_start();
$code = main($argv2);
ob_get_clean();
check('説明文保持実行は成功（exit 0）', $code === 0);
$db2 = new ScrapbookDb($dbPath2);
$bookA = $db2->books['1234|book-a'] ?? [];
check('事前設定の説明文は上書きされない', $bookA['description'] === '事前設定の説明文');
check('name と is_public はインポートで設定される', $bookA['name'] === 'テスト冊子 A' && $bookA['is_public'] === 1);

/* 4. 引数の検証 --------------------------------------------------------- */
ob_start();
$code = main(['import-from-cmm.php']);
ob_get_clean();
check('--osm-id 欠如は拒否（exit 1）', $code === 1);
ob_start();
$code = main(['import-from-cmm.php', '--osm-id=' . $osmId]);
ob_get_clean();
check('--display-name 欠如は拒否（exit 1）', $code === 1);

unlink($fixtureFile);
unlink($dbPath);
unlink($dbPath2);

echo $failures === 0 ? "ALL PASS\n" : "{$failures} FAILED\n";
exit($failures === 0 ? 0 : 1);

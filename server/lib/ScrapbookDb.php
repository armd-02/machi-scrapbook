<?php
/**
 * まちのスクラップブック 専用 SQLite DB の接続・スキーマ・リポジトリ層。
 *
 * - PDO SQLite。接続時に PRAGMA とスキーマ（CREATE TABLE IF NOT EXISTS）を
 *   冪等に準備する。
 * - 日時は UTC の ISO8601 文字列（例: 2026-12-11T00:00:00Z）で保存する。
 *   生成は now() に集約する。
 * - API エンドポイントや認証フローは後続ピースで実装する（ここは DB 層のみ）。
 */

declare(strict_types=1);

require_once __DIR__ . '/AdminOperations.php';

class ScrapbookDb
{
    private PDO $pdo;

    public function __construct(?string $path = null)
    {
        if ($path === null) {
            $path = getenv('SCRAPBOOK_DB_PATH') ?: (__DIR__ . '/../private/scrapbook.sqlite3');
        }
        $dir = dirname($path);
        if (!is_dir($dir)) {
            mkdir($dir, 0775, true);
        }
        $this->pdo = new PDO('sqlite:' . $path);
        $this->pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $this->pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $this->pdo->exec('PRAGMA journal_mode=WAL');
        $this->pdo->exec('PRAGMA foreign_keys=ON');
        $this->pdo->exec('PRAGMA busy_timeout=5000');
        $this->pdo->exec('PRAGMA synchronous=NORMAL');
        $this->createSchema();
        AdminOperations::createSchema($this->pdo);
    }

    /** 後続ピースや移行スクリプト用に PDO を公開する */
    public function pdo(): PDO
    {
        return $this->pdo;
    }

    /** 現在の UTC 時刻を ISO8601 文字列（2026-12-11T00:00:00Z 形式）で返す */
    public static function now(): string
    {
        return gmdate('Y-m-d\TH:i:s\Z');
    }

    /* ------------------------------------------------------------------ */
    /* スキーマ                                                            */
    /* ------------------------------------------------------------------ */

    private function hasBookColumn(string $column): bool
    {
        return in_array($column, $this->pdo->query('PRAGMA table_info(books)')->fetchAll(PDO::FETCH_COLUMN, 1), true);
    }

    private function createSchema(): void
    {
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS users (
    osm_id       INTEGER PRIMARY KEY,
    display_name TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
)
SQL);
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS books (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_osm_id INTEGER NOT NULL REFERENCES users(osm_id),
    book_key     TEXT NOT NULL,
    name         TEXT NOT NULL DEFAULT '',
    description  TEXT NOT NULL DEFAULT '',
    theme        TEXT NOT NULL DEFAULT 'natural',
    is_public    INTEGER NOT NULL DEFAULT 1,
    deleted_at   TEXT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    UNIQUE(owner_osm_id, book_key)
)
SQL);
        // 旧DBを初めて開いた時だけ移行する。同時アクセス時はロック取得後に再確認。
        if (!$this->hasBookColumn('theme') || !$this->hasBookColumn('deleted_at')) {
            $this->pdo->exec('BEGIN IMMEDIATE');
            try {
                if (!$this->hasBookColumn('theme')) {
                    $this->pdo->exec("ALTER TABLE books ADD COLUMN theme TEXT NOT NULL DEFAULT 'natural'");
                }
                if (!$this->hasBookColumn('deleted_at')) {
                    $this->pdo->exec('ALTER TABLE books ADD COLUMN deleted_at TEXT NULL');
                }
                $this->pdo->exec('COMMIT');
            } catch (Throwable $e) {
                $this->pdo->exec('ROLLBACK');
                throw $e;
            }
        }
        // 旧DBのマイグレーション: guild_checked_at は後から追加した
        // （guild 紐付け解決の前回確認日時。冊子ごとの guild 照会間引きに使う）
        if (!$this->hasBookColumn('guild_checked_at')) {
            $this->pdo->exec('BEGIN IMMEDIATE');
            try {
                $this->pdo->exec('ALTER TABLE books ADD COLUMN guild_checked_at TEXT NULL');
                $this->pdo->exec('COMMIT');
            } catch (Throwable $e) {
                $this->pdo->exec('ROLLBACK');
                throw $e;
            }
        }
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS memos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id    INTEGER NOT NULL REFERENCES books(id),
    osmid      TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    memo       TEXT NOT NULL DEFAULT '',
    rating     INTEGER NULL,
    tags_json  TEXT NULL,
    latitude   REAL NULL,
    longitude  REAL NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT NULL,
    UNIQUE(book_id, osmid)
)
SQL);
        // 公開冊子への☆評価（公開マップ一覧の全ユーザー公開冊子対象）。
        // rater_key は評価者の識別子の sha256 ハッシュ（ログイン中ユーザーは
        // ユーザーID由来、未ログインは匿名トークンのハッシュ。平文は保存しない）。
        // UNIQUE(book_id, rater_key) で同一評価者の重複評価を排除し、再評価は上書き。
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS ratings (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id    INTEGER NOT NULL REFERENCES books(id),
    rater_key  TEXT NOT NULL,
    stars      INTEGER NOT NULL CHECK(stars >= 1 AND stars <= 5),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(book_id, rater_key)
)
SQL);
        // 実績の解放記録（server/api/achievements.php）。ユーザー単位で
        // 実績IDごとの解放日時を持つ。既に登録済みの実績は上書きしない
        // （INSERT OR IGNORE で追加のみの入口を共用する）。
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS achievements (
    user_id        INTEGER NOT NULL REFERENCES users(osm_id),
    achievement_id TEXT NOT NULL,
    unlocked_at    TEXT NOT NULL,
    PRIMARY KEY (user_id, achievement_id)
)
SQL);
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash TEXT PRIMARY KEY,
    osm_id     INTEGER NOT NULL REFERENCES users(osm_id),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
)
SQL);
        // システム管理画面（server/api/admin.php）の管理者テーブル。
        // 環境変数 SCRAPBOOK_ADMIN_OSM_IDS の OSM ID は常に管理者扱い
        // （このテーブルが空でも初期管理者で締め出さない）で、
        // このテーブルはテーブル由来の管理者を保持する。
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS admins (
    osm_id          INTEGER PRIMARY KEY,
    display_name    TEXT NOT NULL DEFAULT '',
    added_by_osm_id INTEGER NULL,
    created_at      TEXT NOT NULL
)
SQL);
        // MCP OAuth 認可サーバー用（server/api/oauth.php）。oauth_pending は
        // OSM 認可待ち、oauth_codes はクライアントへ渡す認可コード。
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id     TEXT PRIMARY KEY,
    redirect_uris TEXT NOT NULL,
    client_name   TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL
)
SQL);
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS oauth_pending (
    state            TEXT PRIMARY KEY,
    client_id        TEXT NOT NULL,
    redirect_uri     TEXT NOT NULL,
    code_challenge   TEXT NOT NULL,
    client_state     TEXT NULL,
    osm_code_verifier TEXT NOT NULL,
    created_at       TEXT NOT NULL
)
SQL);
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS oauth_codes (
    code           TEXT PRIMARY KEY,
    client_id      TEXT NOT NULL,
    redirect_uri   TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    osm_id         INTEGER NOT NULL REFERENCES users(osm_id),
    expires_at     TEXT NOT NULL,
    created_at     TEXT NOT NULL
)
SQL);
    }

    /* ------------------------------------------------------------------ */
    /* users                                                              */
    /* ------------------------------------------------------------------ */

    /** OSM ユーザーを upsert する。既存なら display_name と updated_at を更新し、ユーザー行を返す */
    public function upsertUser(int $osmId, string $displayName): array
    {
        $now = self::now();
        $stmt = $this->pdo->prepare(
            'INSERT INTO users (osm_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(osm_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at'
        );
        $stmt->execute([$osmId, $displayName, $now, $now]);
        return $this->findUser($osmId);
    }

    /** 表示名でユーザーを検索する（大文字小文字を区別しない）。無ければ null */
    public function findUserByDisplayName(string $displayName): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM users WHERE LOWER(display_name) = LOWER(?)');
        $stmt->execute([$displayName]);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    private function findUser(int $osmId): array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM users WHERE osm_id = ?');
        $stmt->execute([$osmId]);
        $row = $stmt->fetch();
        if ($row === false) {
            throw new RuntimeException("user not found: osm_id=$osmId");
        }
        return $row;
    }

    /* ------------------------------------------------------------------ */
    /* books                                                              */
    /* ------------------------------------------------------------------ */

    /**
     * 冊子を upsert する。$fields は name/description/theme/is_public の部分指定可。
     * 未指定項目は既存値を保持する（新規時は既定値）。冊子行を返す。
     */
    public function upsertBook(int $ownerOsmId, string $bookKey, array $fields): array
    {
        $existing = $this->getBook($ownerOsmId, $bookKey);
        $now = self::now();
        if ($existing === null) {
            $stmt = $this->pdo->prepare(
                'INSERT INTO books (owner_osm_id, book_key, name, description, theme, is_public, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                $ownerOsmId,
                $bookKey,
                (string) ($fields['name'] ?? ''),
                (string) ($fields['description'] ?? ''),
                $fields['theme'] ?? 'natural',
                isset($fields['is_public']) ? (int) (bool) $fields['is_public'] : 1,
                $now,
                $now,
            ]);
        } else {
            $name = array_key_exists('name', $fields) ? (string) $fields['name'] : $existing['name'];
            $desc = array_key_exists('description', $fields) ? (string) $fields['description'] : $existing['description'];
            $pub = array_key_exists('is_public', $fields) ? (int) (bool) $fields['is_public'] : (int) $existing['is_public'];
            $stmt = $this->pdo->prepare(
                'UPDATE books SET name = ?, description = ?, theme = ?, is_public = ?, updated_at = ?
                 WHERE owner_osm_id = ? AND book_key = ? AND deleted_at IS NULL'
            );
            $stmt->execute([$name, $desc, $fields['theme'] ?? $existing['theme'], $pub, $now, $ownerOsmId, $bookKey]);
        }
        $book = $this->getBook($ownerOsmId, $bookKey);
        if ($book === null) {
            throw new RuntimeException("book not found after upsert: $bookKey");
        }
        return $book;
    }

    /** 冊子が未登録でも、古い端末からの登録を防ぐため削除を記録する。 */
    public function softDeleteBook(int $ownerOsmId, string $bookKey): void
    {
        $now = self::now();
        $stmt = $this->pdo->prepare(
            'INSERT INTO books (owner_osm_id, book_key, is_public, created_at, updated_at, deleted_at)
             VALUES (?, ?, 0, ?, ?, ?)
             ON CONFLICT(owner_osm_id, book_key) DO UPDATE SET
                 is_public = 0, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
             WHERE books.deleted_at IS NULL'
        );
        $stmt->execute([$ownerOsmId, $bookKey, $now, $now, $now]);
    }

    public function deletedBookKeys(int $ownerOsmId): array
    {
        $stmt = $this->pdo->prepare('SELECT book_key FROM books WHERE owner_osm_id = ? AND deleted_at IS NOT NULL');
        $stmt->execute([$ownerOsmId]);
        return $stmt->fetchAll(PDO::FETCH_COLUMN);
    }

    /** 冊子を 1 件取得する。無ければ null */
    public function getBook(int $ownerOsmId, string $bookKey): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM books WHERE owner_osm_id = ? AND book_key = ?');
        $stmt->execute([$ownerOsmId, $bookKey]);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    /**
     * 冊子一覧を返す（updated_at 降順）。
     * 各行に memo_count（deleted_at IS NULL の件数）と owner_display_name を含める。
     * さらに評価の平均（rating_avg・評価0件なら null）・件数（rating_count）・
     * $raterKey 指定時は自分の評価（my_rating・未評価なら null）を含める。
     */
    public function listBooks(?int $ownerOsmId = null, bool $publicOnly = true, ?string $raterKey = null): array
    {
        $sql = 'SELECT b.*, u.display_name AS owner_display_name,
                       (SELECT COUNT(*) FROM memos m WHERE m.book_id = b.id AND m.deleted_at IS NULL) AS memo_count,
                       (SELECT ROUND(AVG(r.stars), 2) FROM ratings r WHERE r.book_id = b.id) AS rating_avg,
                       (SELECT COUNT(*) FROM ratings r WHERE r.book_id = b.id) AS rating_count,
                       (SELECT r.stars FROM ratings r WHERE r.book_id = b.id AND r.rater_key = ?) AS my_rating
                FROM books b JOIN users u ON u.osm_id = b.owner_osm_id';
        $where = ['b.deleted_at IS NULL'];
        // raterKey 無しでも列位置を揃えるため空文字をバインドする（どの rater_key にも一致しない）
        $params = [$raterKey ?? ''];
        if ($ownerOsmId !== null) {
            $where[] = 'b.owner_osm_id = ?';
            $params[] = $ownerOsmId;
        }
        if ($publicOnly) {
            $where[] = 'b.is_public = 1';
        }
        if ($where !== []) {
            $sql .= ' WHERE ' . implode(' AND ', $where);
        }
        $sql .= ' ORDER BY b.updated_at DESC';
        $stmt = $this->pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    /* ------------------------------------------------------------------ */
    /* ratings（公開冊子への☆評価）                                        */
    /* ------------------------------------------------------------------ */

    /**
     * 評価を登録/更新する。同一 (book_id, rater_key) の既存評価は上書き
     * （UNIQUE 制約により評価者の重複評価は存在しない）。$stars は 1〜5。
     */
    public function upsertRating(int $bookId, string $raterKey, int $stars): void
    {
        $now = self::now();
        $stmt = $this->pdo->prepare(
            'INSERT INTO ratings (book_id, rater_key, stars, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(book_id, rater_key) DO UPDATE SET stars = excluded.stars, updated_at = excluded.updated_at'
        );
        $stmt->execute([$bookId, $raterKey, $stars, $now, $now]);
    }

    /** $raterKey の評価（stars）を返す。未評価なら null */
    public function getRating(int $bookId, string $raterKey): ?int
    {
        $stmt = $this->pdo->prepare('SELECT stars FROM ratings WHERE book_id = ? AND rater_key = ?');
        $stmt->execute([$bookId, $raterKey]);
        $row = $stmt->fetch();
        return $row === false ? null : (int) $row['stars'];
    }

    /** 冊子の評価統計を返す。avg は評価0件なら null、小数2桁（例: 3.67） */
    public function ratingStats(int $bookId): array
    {
        $stmt = $this->pdo->prepare('SELECT COUNT(*) AS cnt, ROUND(AVG(stars), 2) AS avg FROM ratings WHERE book_id = ?');
        $stmt->execute([$bookId]);
        $row = $stmt->fetch();
        return [
            'avg' => $row === false || $row['avg'] === null ? null : (float) $row['avg'],
            'count' => (int) ($row['count'] ?? $row['cnt'] ?? 0),
        ];
    }

    /* ------------------------------------------------------------------ */
    /* achievements（実績）                                                */
    /* ------------------------------------------------------------------ */

    /** 特定ユーザーの実績を解放順に返す（[{ achievement_id, unlocked_at }, ...]） */
    public function listAchievements(int $osmId): array
    {
        $stmt = $this->pdo->prepare(
            'SELECT achievement_id, unlocked_at FROM achievements WHERE user_id = ? ORDER BY unlocked_at, achievement_id'
        );
        $stmt->execute([$osmId]);
        return $stmt->fetchAll();
    }

    /**
     * 実績を追加する。既存の (user_id, achievement_id) は上書きしない
     * （INSERT OR IGNORE）。$items は [実績ID => unlockedAt文字列]。
     */
    public function addAchievementsIfAbsent(int $osmId, array $items): void
    {
        if ($items === []) {
            return;
        }
        $stmt = $this->pdo->prepare(
            'INSERT OR IGNORE INTO achievements (user_id, achievement_id, unlocked_at) VALUES (?, ?, ?)'
        );
        foreach ($items as $id => $unlockedAt) {
            $stmt->execute([$osmId, (string) $id, (string) $unlockedAt]);
        }
    }

    /* ------------------------------------------------------------------ */
    /* memos                                                              */
    /* ------------------------------------------------------------------ */

    private const MEMO_FIELDS = ['name', 'memo', 'rating', 'tags_json', 'latitude', 'longitude'];

    /**
     * メモを upsert する。$fields は name/memo/rating/tags_json/latitude/longitude
     * の部分指定可。削除済み（deleted_at あり）の再登録では deleted_at を NULL に戻す。
     * メモ行を返す。
     */
    public function upsertMemo(int $bookId, string $osmid, array $fields): array
    {
        $now = self::now();
        $stmt = $this->pdo->prepare('SELECT * FROM memos WHERE book_id = ? AND osmid = ?');
        $stmt->execute([$bookId, $osmid]);
        $existing = $stmt->fetch();
        if ($existing === false) {
            $row = [
                'name' => (string) ($fields['name'] ?? ''),
                'memo' => (string) ($fields['memo'] ?? ''),
                'rating' => $fields['rating'] ?? null,
                'tags_json' => $fields['tags_json'] ?? null,
                'latitude' => isset($fields['latitude']) ? (float) $fields['latitude'] : null,
                'longitude' => isset($fields['longitude']) ? (float) $fields['longitude'] : null,
            ];
            $stmt = $this->pdo->prepare(
                'INSERT INTO memos (book_id, osmid, name, memo, rating, tags_json, latitude, longitude, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                $bookId, $osmid, $row['name'], $row['memo'], $row['rating'],
                $row['tags_json'], $row['latitude'], $row['longitude'], $now, $now,
            ]);
        } else {
            $name = array_key_exists('name', $fields) ? (string) $fields['name'] : $existing['name'];
            $memo = array_key_exists('memo', $fields) ? (string) $fields['memo'] : $existing['memo'];
            $rating = array_key_exists('rating', $fields) ? $fields['rating'] : $existing['rating'];
            $tags = array_key_exists('tags_json', $fields) ? $fields['tags_json'] : $existing['tags_json'];
            $lat = array_key_exists('latitude', $fields) ? $fields['latitude'] : $existing['latitude'];
            $lon = array_key_exists('longitude', $fields) ? $fields['longitude'] : $existing['longitude'];
            $stmt = $this->pdo->prepare(
                'UPDATE memos SET name = ?, memo = ?, rating = ?, tags_json = ?, latitude = ?, longitude = ?,
                        updated_at = ?, deleted_at = NULL
                 WHERE id = ?'
            );
            $stmt->execute([
                $name, $memo,
                $rating === null ? null : (int) $rating,
                $tags === null ? null : (string) $tags,
                $lat === null ? null : (float) $lat,
                $lon === null ? null : (float) $lon,
                $now,
                $existing['id'],
            ]);
        }
        return $this->getMemo($this->lastMemoId($bookId, $osmid));
    }

    private function lastMemoId(int $bookId, string $osmid): int
    {
        $stmt = $this->pdo->prepare('SELECT id FROM memos WHERE book_id = ? AND osmid = ?');
        $stmt->execute([$bookId, $osmid]);
        $row = $stmt->fetch();
        if ($row === false) {
            throw new RuntimeException("memo not found after upsert: $osmid");
        }
        return (int) $row['id'];
    }

    private function getMemo(int $memoId): array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM memos WHERE id = ?');
        $stmt->execute([$memoId]);
        $row = $stmt->fetch();
        if ($row === false) {
            throw new RuntimeException("memo not found: id=$memoId");
        }
        return $row;
    }

    /** メモを論理削除する。成功時 true（既に削除済みなら false） */
    public function softDeleteMemo(int $memoId): bool
    {
        $stmt = $this->pdo->prepare('UPDATE memos SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
        $stmt->execute([self::now(), self::now(), $memoId]);
        return $stmt->rowCount() === 1;
    }

    /** 手動追加施設（osmid 'local/<UUID>' 形式）のメモ一覧を返す（削除済みを除く） */
    public function listLocalMemosByBook(int $bookId): array
    {
        $stmt = $this->pdo->prepare("SELECT * FROM memos WHERE book_id = ? AND deleted_at IS NULL AND osmid LIKE 'local/%'");
        $stmt->execute([$bookId]);
        return $stmt->fetchAll();
    }

    /** guild 紐付け解決の前回確認日時を now に更新する（冊子ごとの guild 照会間引き用） */
    public function touchBookGuildCheckedAt(int $bookId): void
    {
        $stmt = $this->pdo->prepare('UPDATE books SET guild_checked_at = ? WHERE id = ?');
        $stmt->execute([self::now(), $bookId]);
    }

    /**
     * メモの osmid を確定済み OSM ID に切り替える（guild 紐付け解決）。
     * 対象メモが削除済みでないこと、かつまだ $fromOsmid を保持している場合のみ
     * 切り替える。同じ冊子に $toOsmid のアクティブなメモが既にあれば競合保護で
     * 切り替えない（false を返す。二重表示になる付け替えは行わない）。
     */
    public function switchMemoOsmid(int $memoId, string $fromOsmid, string $toOsmid): bool
    {
        $stmt = $this->pdo->prepare('SELECT book_id FROM memos WHERE id = ?');
        $stmt->execute([$memoId]);
        $row = $stmt->fetch();
        if ($row === false) {
            return false;
        }
        $stmt = $this->pdo->prepare('SELECT 1 FROM memos WHERE book_id = ? AND osmid = ? AND deleted_at IS NULL AND id <> ?');
        $stmt->execute([(int) $row['book_id'], $toOsmid, $memoId]);
        if ($stmt->fetch() !== false) {
            return false; // 競合保護: 付け替え先が既に同冊子にある
        }
        $stmt = $this->pdo->prepare('UPDATE memos SET osmid = ?, updated_at = ? WHERE id = ? AND osmid = ? AND deleted_at IS NULL');
        $stmt->execute([$toOsmid, self::now(), $memoId, $fromOsmid]);
        return $stmt->rowCount() === 1;
    }

    /** 冊子のメモ一覧を返す。既定は削除済みを除く */
    public function listMemosByBook(int $bookId, bool $includeDeleted = false): array
    {
        $sql = 'SELECT * FROM memos WHERE book_id = ?';
        if (!$includeDeleted) {
            $sql .= ' AND deleted_at IS NULL';
        }
        $sql .= ' ORDER BY id';
        $stmt = $this->pdo->prepare($sql);
        $stmt->execute([$bookId]);
        return $stmt->fetchAll();
    }

    /**
     * ユーザー所有の冊子のメモ一覧を返す。各行に book_key と book_name を含める。
     * $publicOnly=true では公開冊子のメモだけを対象にする。
     */
    public function listMemosByOwner(int $ownerOsmId, bool $publicOnly = true, bool $includeDeleted = false): array
    {
        $sql = 'SELECT m.*, b.book_key AS book_key, b.name AS book_name
                FROM memos m JOIN books b ON b.id = m.book_id
                WHERE b.owner_osm_id = ? AND b.deleted_at IS NULL';
        $params = [$ownerOsmId];
        if ($publicOnly) {
            $sql .= ' AND b.is_public = 1';
        }
        if (!$includeDeleted) {
            $sql .= ' AND m.deleted_at IS NULL';
        }
        $sql .= ' ORDER BY m.id';
        $stmt = $this->pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    /* ------------------------------------------------------------------ */
    /* auth_tokens                                                        */
    /* ------------------------------------------------------------------ */

    /**
     * 認証トークンを発行し、64桁hexの平文トークンを返す。
     * DB には sha256 ハッシュのみ保存する。
     */
    public function createAuthToken(int $osmId, int $ttlSeconds = 2592000): string
    {
        $token = bin2hex(random_bytes(32));
        $stmt = $this->pdo->prepare(
            'INSERT INTO auth_tokens (token_hash, osm_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
        );
        $stmt->execute([
            hash('sha256', $token),
            $osmId,
            gmdate('Y-m-d\TH:i:s\Z', time() + $ttlSeconds),
            self::now(),
        ]);
        return $token;
    }

    /** トークンを検証する。有効なら users の行、無効・期限切れなら null を返す */
    public function verifyAuthToken(string $token): ?array
    {
        $now = self::now();
        $stmt = $this->pdo->prepare(
            'SELECT u.* FROM users u
             JOIN auth_tokens t ON t.osm_id = u.osm_id
             WHERE t.token_hash = ? AND t.expires_at > ?'
        );
        $stmt->execute([hash('sha256', $token), $now]);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    /* ------------------------------------------------------------------ */
    /* admins（システム管理画面）                                          */
    /* ------------------------------------------------------------------ */

    /** 管理者（テーブル由来）を登録日時の順に返す */
    public function listAdmins(): array
    {
        $rows = $this->pdo->query(
            'SELECT osm_id, display_name, added_by_osm_id, created_at FROM admins ORDER BY created_at, osm_id'
        )->fetchAll();
        return $rows;
    }

    /** OSM ID の管理者行を返す（なければ null） */
    public function findAdmin(int $osmId): ?array
    {
        $stmt = $this->pdo->prepare(
            'SELECT osm_id, display_name, added_by_osm_id, created_at FROM admins WHERE osm_id = ?'
        );
        $stmt->execute([$osmId]);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    /**
     * 管理者を追加する。既存なら display_name だけを更新して成功扱い
     * （冪等。created_at / added_by_osm_id は最初の登録のまま残す）。
     */
    public function addAdmin(int $osmId, string $displayName, ?int $addedByOsmId = null): void
    {
        $stmt = $this->pdo->prepare(
            'INSERT INTO admins (osm_id, display_name, added_by_osm_id, created_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(osm_id) DO UPDATE SET display_name = excluded.display_name'
        );
        $stmt->execute([$osmId, $displayName, $addedByOsmId, self::now()]);
    }

    /** 管理者を削除する。削除したら true、行がなければ false */
    public function removeAdmin(int $osmId): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM admins WHERE osm_id = ?');
        $stmt->execute([$osmId]);
        return $stmt->rowCount() > 0;
    }

    /* ------------------------------------------------------------------ */
    /* oauth_clients                                                       */
    /* ------------------------------------------------------------------ */

    /** OAuth クライアントを登録する。redirect_uris は JSON 配列で保存する */
    public function createOAuthClient(string $clientId, array $redirectUris, string $clientName = ''): void
    {
        $stmt = $this->pdo->prepare(
            'INSERT INTO oauth_clients (client_id, redirect_uris, client_name, created_at) VALUES (?, ?, ?, ?)'
        );
        $stmt->execute([
            $clientId,
            json_encode(array_values($redirectUris), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            $clientName,
            self::now(),
        ]);
    }

    /** OAuth クライアントを取得する。redirect_uris は配列にデコード済み。無ければ null */
    public function getOAuthClient(string $clientId): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM oauth_clients WHERE client_id = ?');
        $stmt->execute([$clientId]);
        $row = $stmt->fetch();
        if ($row === false) {
            return null;
        }
        $uris = json_decode((string) $row['redirect_uris'], true);
        $row['redirect_uris'] = is_array($uris) ? $uris : [];
        return $row;
    }

    /** OAuth クライアントを削除する。成功時 true（存在しなければ false） */
    public function deleteOAuthClient(string $clientId): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM oauth_clients WHERE client_id = ?');
        $stmt->execute([$clientId]);
        return $stmt->rowCount() === 1;
    }

    /* ------------------------------------------------------------------ */
    /* oauth_pending（OSM 認可待ち）                                       */
    /* ------------------------------------------------------------------ */

    public function createOAuthPending(
        string $state,
        string $clientId,
        string $redirectUri,
        string $codeChallenge,
        ?string $clientState,
        string $osmCodeVerifier
    ): void {
        $stmt = $this->pdo->prepare(
            'INSERT INTO oauth_pending (state, client_id, redirect_uri, code_challenge, client_state, osm_code_verifier, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([$state, $clientId, $redirectUri, $codeChallenge, $clientState, $osmCodeVerifier, self::now()]);
    }

    /** OSM 認可待ちの行を取得する。無ければ null */
    public function getOAuthPending(string $state): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM oauth_pending WHERE state = ?');
        $stmt->execute([$state]);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    /** OSM 認可待ちの行を削除する。成功時 true（存在しなければ false） */
    public function deleteOAuthPending(string $state): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM oauth_pending WHERE state = ?');
        $stmt->execute([$state]);
        return $stmt->rowCount() === 1;
    }

    /** 期限切れ（作成から $ttlSeconds 超）の oauth_pending を掃除し、削除件数を返す */
    public function purgeExpiredOAuthPending(int $ttlSeconds = 600): int
    {
        $cutoff = gmdate('Y-m-d\TH:i:s\Z', time() - $ttlSeconds);
        $stmt = $this->pdo->prepare('DELETE FROM oauth_pending WHERE created_at <= ?');
        $stmt->execute([$cutoff]);
        return $stmt->rowCount();
    }

    /* ------------------------------------------------------------------ */
    /* oauth_codes（クライアントへ渡す認可コード）                          */
    /* ------------------------------------------------------------------ */

    /** 認可コードを保存する（有効期限は $ttlSeconds 後）。 */
    public function createOAuthCode(
        string $code,
        string $clientId,
        string $redirectUri,
        string $codeChallenge,
        int $osmId,
        int $ttlSeconds = 600
    ): void {
        $stmt = $this->pdo->prepare(
            'INSERT INTO oauth_codes (code, client_id, redirect_uri, code_challenge, osm_id, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([
            $code,
            $clientId,
            $redirectUri,
            $codeChallenge,
            $osmId,
            gmdate('Y-m-d\TH:i:s\Z', time() + $ttlSeconds),
            self::now(),
        ]);
    }

    /** 認可コードの行を取得する。無ければ null（期限チェックは呼出側） */
    public function getOAuthCode(string $code): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM oauth_codes WHERE code = ?');
        $stmt->execute([$code]);
        $row = $stmt->fetch();
        return $row === false ? null : $row;
    }

    /** 認可コードを削除する。成功時 true（存在しなければ false） */
    public function deleteOAuthCode(string $code): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM oauth_codes WHERE code = ?');
        $stmt->execute([$code]);
        return $stmt->rowCount() === 1;
    }

    /** 期限切れの oauth_codes を掃除し、削除件数を返す */
    public function purgeExpiredOAuthCodes(): int
    {
        $stmt = $this->pdo->prepare('DELETE FROM oauth_codes WHERE expires_at <= ?');
        $stmt->execute([self::now()]);
        return $stmt->rowCount();
    }
}
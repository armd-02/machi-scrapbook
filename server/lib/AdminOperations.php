<?php

declare(strict_types=1);

final class AdminOperations
{
    private const BAD_COORDINATES = '(m.latitude IS NULL) <> (m.longitude IS NULL)
        OR (m.latitude IS NOT NULL AND (typeof(m.latitude) NOT IN (\'integer\', \'real\') OR m.latitude NOT BETWEEN -90 AND 90))
        OR (m.longitude IS NOT NULL AND (typeof(m.longitude) NOT IN (\'integer\', \'real\') OR m.longitude NOT BETWEEN -180 AND 180))';
    private const BAD_RATING = "m.rating IS NOT NULL AND (typeof(m.rating) <> 'integer' OR m.rating NOT BETWEEN 0 AND 5)";

    public function __construct(private PDO $pdo)
    {
    }

    public static function createSchema(PDO $pdo): void
    {
        $pdo->exec('CREATE TABLE IF NOT EXISTS sync_activity (
            id INTEGER PRIMARY KEY,
            osm_id INTEGER NOT NULL REFERENCES users(osm_id),
            status INTEGER NOT NULL,
            detail TEXT NULL,
            created_at TEXT NOT NULL
        )');
        $pdo->exec('CREATE INDEX IF NOT EXISTS sync_activity_created ON sync_activity(created_at)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS sync_activity_user ON sync_activity(osm_id, id)');
        $pdo->exec('CREATE TABLE IF NOT EXISTS admin_repairs (
            id INTEGER PRIMARY KEY,
            admin_osm_id INTEGER NOT NULL,
            memo_id INTEGER NOT NULL,
            issue TEXT NOT NULL,
            previous_values TEXT NOT NULL,
            created_at TEXT NOT NULL
        )');
    }

    public function recordSync(int $osmId, int $status, ?string $detail = null): void
    {
        $stmt = $this->pdo->prepare('INSERT INTO sync_activity (osm_id, status, detail, created_at) VALUES (?, ?, ?, ?)');
        $stmt->execute([$osmId, $status, $detail, ScrapbookDb::now()]);
    }

    public function overview(?int $osmId): array
    {
        $activity = $this->pdo->prepare('SELECT a.id, a.osm_id, u.display_name, a.status, a.detail, a.created_at
            FROM sync_activity a JOIN users u ON u.osm_id = a.osm_id'
            . ($osmId === null ? '' : ' WHERE a.osm_id = ?')
            . ' ORDER BY a.id DESC LIMIT 50');
        $activity->execute($osmId === null ? [] : [$osmId]);
        $coords = self::BAD_COORDINATES;
        $rating = self::BAD_RATING;
        $issues = $this->pdo->prepare("SELECT m.id, m.name, m.osmid, b.name AS book_name,
                b.owner_osm_id AS osm_id, u.display_name,
                CAST(m.latitude AS TEXT) AS latitude, CAST(m.longitude AS TEXT) AS longitude,
                CAST(m.rating AS TEXT) AS rating,
                CASE WHEN ($coords) THEN 1 ELSE 0 END AS bad_coordinates,
                CASE WHEN ($rating) THEN 1 ELSE 0 END AS bad_rating
            FROM memos m JOIN books b ON b.id = m.book_id JOIN users u ON u.osm_id = b.owner_osm_id
            WHERE m.deleted_at IS NULL AND b.deleted_at IS NULL AND (($coords) OR ($rating))"
            . ($osmId === null ? '' : ' AND b.owner_osm_id = ?')
            . ' ORDER BY m.id DESC LIMIT 50');
        $issues->execute($osmId === null ? [] : [$osmId]);
        $zone = new DateTimeZone('Asia/Tokyo');
        $now = new DateTimeImmutable('now', $zone);
        return [
            'activity' => $activity->fetchAll(),
            'issues' => $issues->fetchAll(),
            'weeks' => $this->periods($now->modify('monday this week')->setTime(0, 0), 'week', $osmId),
            'months' => $this->periods($now->modify('first day of this month')->setTime(0, 0), 'month', $osmId),
        ];
    }

    private function periods(DateTimeImmutable $start, string $unit, ?int $osmId): array
    {
        $stmt = $this->pdo->prepare('SELECT COUNT(*) AS total,
            COUNT(CASE WHEN status >= 400 THEN 1 END) AS failed,
            COUNT(DISTINCT CASE WHEN status = 200 THEN osm_id END) AS active_users
            FROM sync_activity WHERE created_at >= ? AND created_at < ?'
            . ($osmId === null ? '' : ' AND osm_id = ?'));
        $utc = new DateTimeZone('UTC');
        $periods = [];
        for ($i = 0; $i < 12; $i++) {
            $end = $start->modify("+1 $unit");
            $params = [
                $start->setTimezone($utc)->format('Y-m-d\TH:i:s\Z'),
                $end->setTimezone($utc)->format('Y-m-d\TH:i:s\Z'),
            ];
            if ($osmId !== null) {
                $params[] = $osmId;
            }
            $stmt->execute($params);
            $periods[] = ['start' => $start->format('Y-m-d'), 'end' => $end->modify('-1 day')->format('Y-m-d')] + $stmt->fetch();
            $start = $start->modify("-1 $unit");
        }
        return $periods;
    }

    public function repair(int $adminId, int $memoId, string $issue): bool
    {
        [$condition, $fields, $reset] = match ($issue) {
            'coordinates' => [self::BAD_COORDINATES, 'CAST(m.latitude AS TEXT) AS latitude, CAST(m.longitude AS TEXT) AS longitude', 'latitude = NULL, longitude = NULL'],
            'rating' => [self::BAD_RATING, 'CAST(m.rating AS TEXT) AS rating', 'rating = NULL'],
        };
        $this->pdo->exec('BEGIN IMMEDIATE');
        try {
            $find = $this->pdo->prepare("SELECT $fields FROM memos m JOIN books b ON b.id = m.book_id
                WHERE m.id = ? AND m.deleted_at IS NULL AND b.deleted_at IS NULL AND ($condition)");
            $find->execute([$memoId]);
            $previous = $find->fetch();
            $find->closeCursor();
            if ($previous === false) {
                $this->pdo->exec('ROLLBACK');
                return false;
            }
            $now = ScrapbookDb::now();
            $update = $this->pdo->prepare("UPDATE memos SET $reset, updated_at = ? WHERE id = ?");
            $update->execute([$now, $memoId]);
            $audit = $this->pdo->prepare('INSERT INTO admin_repairs
                (admin_osm_id, memo_id, issue, previous_values, created_at) VALUES (?, ?, ?, ?, ?)');
            $audit->execute([$adminId, $memoId, $issue, json_encode($previous, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE), $now]);
            $this->pdo->exec('COMMIT');
            return true;
        } catch (Throwable $error) {
            $this->pdo->exec('ROLLBACK');
            throw $error;
        }
    }
}

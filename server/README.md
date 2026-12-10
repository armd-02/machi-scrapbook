# SQLite バックアップ

さくらのレンタルサーバーで、PDO SQLite が有効な CLI 版 PHP を使います。毎日 04:17 に実行する cron 設定例です。

```cron
17 4 * * * php ~/www/machi-scrapbook-server/bin/backup.php
```

既定の DB は `private/scrapbook.sqlite3` です。別の場所に置く場合は、cron の実行環境で `SCRAPBOOK_DB_PATH` を指定してください。DB と同じディレクトリの `backups/` に、日本時間の日時を付けたスナップショットを作成し、新しい14世代を保持します。

復旧時はアプリからの DB アクセスとバックアップの実行を止めます。使用するスナップショットを `private/scrapbook.sqlite3`（または設定済みの DB パス）にコピーして差し替え、元の DB の `-wal` と `-shm` ファイルが残っていれば削除してからアプリを再開してください。

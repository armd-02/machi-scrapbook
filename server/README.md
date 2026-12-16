# SQLite バックアップ

さくらのレンタルサーバーで、PDO SQLite が有効な CLI 版 PHP を使います。毎日 04:17 に実行する cron 設定例です。

```cron
17 4 * * * php ~/www/machi-scrapbook-server/bin/backup.php
```

既定の DB は `private/scrapbook.sqlite3` です。別の場所に置く場合は、cron の実行環境で `SCRAPBOOK_DB_PATH` を指定してください。DB と同じディレクトリの `backups/` に、日本時間の日時を付けたスナップショットを作成し、新しい14世代を保持します。

復旧時はアプリからの DB アクセスとバックアップの実行を止めます。使用するスナップショットを `private/scrapbook.sqlite3`（または設定済みの DB パス）にコピーして差し替え、元の DB の `-wal` と `-shm` ファイルが残っていれば削除してからアプリを再開してください。

## システム管理画面の管理者設定

管理 API（`server/api/admin.php`）は Bearer 認証済みかつ管理者のユーザーだけを許可します。管理者は次の2つの由来で判定します。

1. **環境変数 `SCRAPBOOK_ADMIN_OSM_IDS`**（カンマ区切りの OSM ID）。常に管理者扱いで、`admins` テーブルが空でも初期管理者で締め出しません。この由来の管理者は削除できません。
2. **`admins` テーブル**（管理者追加 API `POST ?action=admins` で登録）。削除できますが、実効的な管理者が0人になる操作はできません。

デプロイ時の設定方法:

1. 初期管理者は K_Sakanoshita です。OSM ID は本番 DB の `users` テーブルで確認します（例: `sqlite3 private/scrapbook.sqlite3 'SELECT osm_id, display_name FROM users;'`）。
2. 確認した OSM ID をcron／Webサーバーの実行環境変数 `SCRAPBOOK_ADMIN_OSM_IDS` に設定します（複数の場合はカンマ区切り）。例: `SCRAPBOOK_ADMIN_OSM_IDS=123456`
3. 既存DBには初回アクセス時に `admins` テーブルが自動で作られます（既存の冪等スキーマ準備と同じ方式）。

`SCRAPBOOK_DB_PATH` と同様に、Web（php-cgi）とcronの両方の実行環境で参照されます。環境側の変更が必要ないよう、既定値はありません（未設定でもテーブル由来の管理者は使えます）。

## MCP OAuth のメタデータ

デプロイ時は、さくらのドキュメントルート `www` 直下の `.well-known` に、次の公開パスで各スクリプトの JSON 応答が返るように配置します。

| 生成スクリプト | 公開パスに対応する配置先 |
| --- | --- |
| `server/well-known/oauth-protected-resource.php` | `www/.well-known/oauth-protected-resource/machi-scrapbook-server/mcp.php` |
| `server/well-known/oauth-authorization-server.php` | `www/.well-known/oauth-authorization-server/machi-scrapbook-server` |

認可サーバーメタデータの公開パスには拡張子がありません。このパスで PHP が実行されるように設定するか、スクリプトが出力した JSON を上記の場所に置いて `Content-Type: application/json` で配信します。


## 同期時の冊子削除

認証済みの `POST /api/sync.php` で `deleted_books` に削除する冊子キーの配列を送ります。サーバーはアカウントと冊子キーの組み合わせで削除を保持し、古い端末から同じキーの冊子や施設が届いても公開データを復活させません。認証済みの `GET /api/memos.php` は確認済みの削除キーを `deleted_books` で返します。既存のSQLiteデータベースには初回アクセス時に `books.deleted_at` が追加されます。

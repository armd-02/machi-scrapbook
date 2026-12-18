# 公開マップOGP差し替え Worker (#82)

machi-scrapbook.openacrossbase.net の `/map/*` と `/scrapbooks/*` への GET を
Cloudflare Worker で受け、GitHub Pages の元ページに OGPタグ
（og:title / og:description / og:image / og:url / twitter:*）を差し込んで返す。
冊子情報はサーバー側（armd-01）の `api/ogp.php?action=info`（ピース1/2）から取る。

- `src/index.js`: Worker 本体（HTMLRewriter で差し替え）
- `src/ogp.js`: 差し替えロジックの純粋関数（判定・URL組立・OGP値計算・単体テストあり）

情報取得に失敗・404 のときは元のHTMLをそのまま返す。対象以外のパス・メソッドは素通し。

## デプロイ手順

Cloudflare 側の設定（DNS など）はユーザーが行う前提。

### 1. 事前準備（Cloudflare ダッシュボード）

1. `openacrossbase.net` のゾーンで、`machi-scrapbook` の DNS レコードが
   **Cloudflare 経由（オレンジ雲＝プロキシ有効）** になっていることを確認する。
   グレー雲（DNS のみ）だと Worker のルートが効かない。
2. API トークンを用意する（ダッシュボード → マイプロファイル → API トークン →
   「Workers Scripts: Edit」スコープ、または `wrangler login` で代用）。

### 2. デプロイ

```bash
cd worker
CLOUDFLARE_API_TOKEN=<トークン> npx wrangler deploy
# または wrangler login 済みなら: npx wrangler deploy
```

`wrangler.toml` の routes（`/map/*` と `/scrapbooks/*`）がそのままルートになる。

### 3. 確認方法

```bash
# 差し替え済みHTMLが返る（userid/book_key 付きの公開マップURL）
curl -s 'https://machi-scrapbook.openacrossbase.net/map/?userid=<OSMユーザーID>&book_key=<bookKey>' \
  | grep -E 'og:(title|description|image|url)|twitter:'

# タイトル例: <冊子名>｜<作者名>さんの公開スクラップマップ
# og:image は https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/ogp.php?action=image&...

# userid のみ / 引数なし
curl -s 'https://machi-scrapbook.openacrossbase.net/map/?userid=<OSMユーザーID>' | grep 'og:title'
curl -s 'https://machi-scrapbook.openacrossbase.net/map/' | grep 'og:title'   # 「公開スクラップマップ」

# 対象外パスは素通し（Worker を経由しない＝従来どおり GitHub Pages）
curl -sI 'https://machi-scrapbook.openacrossbase.net/' | head -5
```

SNS（X / Facebook など）にURLを貼ってプレビューが出ることを確認する。
Facebook はキャッシュが残ることがあるので、
[シェアデバッガ](https://developers.facebook.com/tools/debug/) で再取得する。

## ローカルテスト

```bash
npm test  # リポジトリルートで実行（worker/src/__tests__/ogp.test.js を含む）
```

## 補足

- 情報 API の応答は Worker 側で 300 秒キャッシュする（`cf.cacheTtl`）。
- 画像の再生成・キャッシュはサーバー側（ピース1/2）が担当する。
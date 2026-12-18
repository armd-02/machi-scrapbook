/**
 * (#82) 公開マップOGP差し替え Worker（ピース2/2: 純粋関数部分）
 *
 * Cloudflare Worker（index.js）から呼び出される、Cloudflare ランタイムに
 * 依存しないロジックを切り出したもの。単体テスト（__tests__/ogp.test.js）は
 * このモジュールのみを対象にする。
 *
 * 冊子情報はサーバー側（ピース1/2）の api/ogp.php から取得する:
 *   GET https://armd-01.sakura.ne.jp/machi-scrapbook-server/api/ogp.php
 *       ?action=info[&userid=..][&book_key=..]
 *   戻り値（JSON）:
 *     userid & book_key: { book_name, owner_display_name, description, memo_count, image_url }
 *     userid のみ:       { owner_display_name, book_count, image_url }
 *     両方なし:          { book_count, image_url }
 */

/** OGP API（ピース1/2）のベース URL */
export const API_BASE = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server'

/** 差し替え対象のプレフィックス（パス） */
const TARGET_PREFIXES = ['/map', '/scrapbooks']

/**
 * リクエスト URL が OGP 差し替え対象か判定する。
 * GET かつ /map/* または /scrapbooks/* のときだけ true。
 *
 * @param {{method: string, pathname: string}} url
 * @returns {boolean}
 */
export function isRewriteTarget(url) {
  if (url.method !== 'GET') return false
  return TARGET_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)
  )
}

/**
 * リクエスト URL から OGP 情報のキー（userid / book_key）を取り出す。
 * どちらも無い場合は空文字（サイト全体 information になる）。
 *
 * @param {URL} url
 * @returns {{userid: string, bookKey: string}}
 */
export function extractOgpParams(url) {
  return {
    userid: (url.searchParams.get('userid') || '').trim(),
    bookKey: (url.searchParams.get('book_key') || '').trim(),
  }
}

/**
 * 情報取得 API（action=info）の URL を作る。
 * 空の引数は付けない。
 *
 * @param {string} userid
 * @param {string} bookKey
 * @returns {string}
 */
export function buildInfoUrl(userid, bookKey) {
  const u = new URL(`${API_BASE}/api/ogp.php`)
  u.searchParams.set('action', 'info')
  if (userid !== '') u.searchParams.set('userid', userid)
  if (bookKey !== '') u.searchParams.set('book_key', bookKey)
  return u.toString()
}

/**
 * API が返した相対 image_url を絶対 URL にする。
 * 絶対 URL はそのまま、/ で始まる相対パスは API_BASE を付ける。
 * 解決できない場合は null。
 *
 * @param {unknown} imageUrl
 * @returns {string|null}
 */
export function absoluteImageUrl(imageUrl) {
  if (typeof imageUrl !== 'string' || imageUrl === '') return null
  if (/^https?:\/\//i.test(imageUrl)) return imageUrl
  if (imageUrl.startsWith('/')) return API_BASE + imageUrl
  return null
}

/**
 * 説明文を作る。API の description があればそれを使い、
 * 無ければスコープに応じた既定文にフォールバックする。
 */
function pickDescription(info, author, bookName) {
  if (typeof info.description === 'string' && info.description.trim() !== '') {
    return info.description.trim()
  }
  if (author !== '' && bookName !== '') {
    return `${author}さんの公開スクラップマップ。「${bookName}」の掲載施設を地図から探せます。`
  }
  if (author !== '') {
    return `${author}さんの公開スクラップマップ。公開中の施設を地図から探せます。`
  }
  return '公開スクラップブックに掲載された施設を地図から探せます。'
}

/**
 * 情報取得 API の応答とページ URL から、差し替えるOGP値を作る。
 *
 * タイトルの規則:
 *   冊子（book_name あり）: 「<冊子名>｜<作者名>さんの公開スクラップマップ」
 *   userid のみ（作者名のみの応答）: 「<作者名>さんの公開スクラップマップ」
 *   引数なし（サイト全体）: 「公開スクラップマップ」
 *
 * @param {{book_name?: string, owner_display_name?: string, description?: string, image_url?: string}} info
 * @param {string} pageUrl 差し替え対象ページの絶対 URL（og:url に使う）
 * @returns {{title: string, description: string, image: string|null, url: string}}
 */
export function buildOgpMeta(info, pageUrl) {
  const source = (info !== null && typeof info === 'object') ? info : {}
  const author = typeof source.owner_display_name === 'string'
    ? source.owner_display_name.trim() : ''
  const bookName = typeof source.book_name === 'string'
    ? source.book_name.trim() : ''

  let title
  if (author !== '' && bookName !== '') {
    title = `${bookName}｜${author}さんの公開スクラップマップ`
  } else if (author !== '') {
    title = `${author}さんの公開スクラップマップ`
  } else {
    title = '公開スクラップマップ'
  }

  return {
    title,
    description: pickDescription(source, author, bookName),
    image: absoluteImageUrl(source.image_url),
    url: pageUrl,
  }
}
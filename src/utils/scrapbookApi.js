/**
 * 専用 SQLite サーバー（machi-scrapbook-server）の公開読み取り API クライアント。
 *
 * CMM（cmapmaker）の Activity 一覧（fetchActivities）に代わり、公開マップ
 * （/map/）の読み取りに使う。認証不要の GET だけを使う（書き込み・同期は
 * cmmSync 側の既存経路・後続ピース）。
 *
 * - GET /api/books.php                … 全公開冊子一覧（探索用）
 * - GET /api/books.php?user=<userid>  … その利用者（OSM 表示名）の公開冊子一覧
 * - GET /api/memos.php?user=<userid>&book_key=<key> … 公開冊子のメモ一覧
 * - GET /api/memos.php?user=<userid>  … その利用者の公開冊子すべてのメモ
 *
 * 応答の形（サーバー側 server/api/books.php・memos.php が正）:
 * - 冊子: { book_key, name, description, is_public, memo_count, owner_display_name, updated_at }
 * - メモ: { id, osmid, name, memo, rating, tags（オブジェクト）, latitude, longitude,
 *           book_key, book_name, created_at, updated_at }
 * - エラー: { error: '<メッセージ>' }（HTTP 非 2xx）
 *
 * userid は OSM の表示名。表示名は空白・日本語を含むため URL エンコードする。
 */

export const SCRAPBOOK_API_BASE_URL = 'https://armd-01.sakura.ne.jp/machi-scrapbook-server/api'

/** 公開読み取り API の通信・応答エラー。status は HTTP ステータス（無ければ null）。 */
export class ScrapbookApiError extends Error {
  constructor({ message = '公開マップの読み取りに失敗しました', status = null } = {}) {
    super(message)
    this.name = 'ScrapbookApiError'
    this.status = status
  }
}

/** GET リクエストして JSON を返す。非 2xx・不正応答は ScrapbookApiError を投げる。 */
async function apiGet(path, params) {
  const query = params?.toString() ?? ''
  let res
  try {
    res = await fetch(`${SCRAPBOOK_API_BASE_URL}${path}${query ? `?${query}` : ''}`, {
      headers: { Accept: 'application/json' },
    })
  } catch (err) {
    throw new ScrapbookApiError({ message: `ネットワークエラー: ${err && err.message ? err.message : err}` })
  }
  const text = await res.text()
  let payload = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }
  if (!res.ok) {
    const message =
      payload != null && typeof payload === 'object' && typeof payload.error === 'string' && payload.error !== ''
        ? payload.error
        : `HTTP ${res.status}`
    throw new ScrapbookApiError({ status: res.status, message })
  }
  return payload
}

/** 公開冊子一覧を返す。userid があればその利用者分、なければ全公開冊子。 */
export async function fetchPublicBooks(userid = null) {
  const params = new URLSearchParams()
  if (typeof userid === 'string' && userid !== '') params.set('user', userid)
  const payload = await apiGet('/books.php', params)
  if (payload == null || !Array.isArray(payload.books)) {
    throw new ScrapbookApiError({ message: '冊子一覧の応答形式が不正です' })
  }
  return payload.books
}

/** 公開冊子（book_key 指定）のメモ一覧を返す。冊子が非公開・不存在は 404 エラー。 */
export async function fetchPublicBookMemos(userid, bookKey) {
  if (typeof userid !== 'string' || userid === '' || typeof bookKey !== 'string' || bookKey === '') {
    throw new ScrapbookApiError({ message: 'user と book_key は必須です' })
  }
  const params = new URLSearchParams({ user: userid, book_key: bookKey })
  const payload = await apiGet('/memos.php', params)
  if (payload == null || !Array.isArray(payload.memos)) {
    throw new ScrapbookApiError({ message: 'メモ一覧の応答形式が不正です' })
  }
  return payload.memos
}

/** 利用者の公開冊子すべてのメモ一覧を返す（旧 URL の book 名絞り込みに使用）。 */
export async function fetchPublicOwnerMemos(userid) {
  if (typeof userid !== 'string' || userid === '') {
    throw new ScrapbookApiError({ message: 'user は必須です' })
  }
  const params = new URLSearchParams({ user: userid })
  const payload = await apiGet('/memos.php', params)
  if (payload == null || !Array.isArray(payload.memos)) {
    throw new ScrapbookApiError({ message: 'メモ一覧の応答形式が不正です' })
  }
  return payload.memos
}
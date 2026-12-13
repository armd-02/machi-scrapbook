/**
 * 専用 SQLite サーバー（machi-scrapbook-server）の公開読み取り API クライアント。
 *
 * CMM（cmapmaker）の Activity 一覧（fetchActivities）に代わり、公開マップ
 * （/map/）の読み取りに使う。読み取りは認証不要の GET、冊子評価の登録は
 * POST /api/ratings.php（ログイン中なら Bearer・未ログインなら匿名トークン）を
 * 使う。書き込み・同期は cmmSync 側の既存経路・後続ピース）。
 *
 * - GET /api/books.php                … 全公開冊子一覧（探索用）
 * - GET /api/books.php?user=<userid>  … その利用者（OSM 表示名）の公開冊子一覧
 * - GET /api/memos.php?user=<userid>&book_key=<key> … 公開冊子のメモ一覧
 * - GET /api/memos.php?user=<userid>  … その利用者の公開冊子すべてのメモ
 * - POST /api/ratings.php             … 公開冊子の評価（☆1〜5・登録/更新）
 *
 * 応答の形（サーバー側 server/api/books.php・memos.php・ratings.php が正）:
 * - 冊子: { book_key, name, description, is_public, memo_count, owner_display_name, updated_at,
 *           rating_avg, rating_count, my_rating }（評価列は新サーバーが追加）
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


/** GET リクエストして JSON を返す。非 2xx・不正応答は ScrapbookApiError を投げる。
 * bearer があれば Authorization: Bearer を付ける（ログイン中の評価表示用）。 */
async function apiGet(path, params, bearer = null) {
  const query = params?.toString() ?? ''
  let res
  try {
    res = await fetch(`${SCRAPBOOK_API_BASE_URL}${path}${query ? `?${query}` : ''}`, {
      headers: {
        Accept: 'application/json',
        ...(bearer != null && { Authorization: `Bearer ${bearer}` }),
      },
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

/**
 * JSON を POST して JSON を返す。非 2xx・不正応答は ScrapbookApiError を投げる。
 * bearer があれば Authorization: Bearer で送る（ログイン中の評価登録用）。
 */
async function apiPost(path, body, bearer = null) {
  let res
  try {
    res = await fetch(`${SCRAPBOOK_API_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(bearer != null && { Authorization: `Bearer ${bearer}` }),
      },
      body: JSON.stringify(body),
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

/**
 * 公開冊子一覧を返す。userid があればその利用者分、なければ全公開冊子。
 * raterToken を渡すと各冊子の「自分の評価」（my_rating）も返る。
 * 応答に rating_avg / rating_count / my_rating は新サーバーが追加した列
 * （古いサーバーでは欠落する。booksToGroups 側で null に落とす）。
 *
 * @param {string|null} userid
 * @param {{ raterToken?: string|null, bearer?: string|null }} [options]
 */
export async function fetchPublicBooks(userid = null, { raterToken = null, bearer = null } = {}) {
  const params = new URLSearchParams()
  if (typeof userid === 'string' && userid !== '') params.set('user', userid)
  if (typeof raterToken === 'string' && raterToken !== '') params.set('rater_token', raterToken)
  const payload = await apiGet('/books.php', params, bearer)
  if (payload == null || !Array.isArray(payload.books)) {
    throw new ScrapbookApiError({ message: '冊子一覧の応答形式が不正です' })
  }
  return payload.books
}

/**
 * 公開冊子を評価する（登録・更新）。サーバーは同一評価者の再評価を上書きし、
 * 更新後の { book_key, avg, count, my_rating } を返す（server/api/ratings.php）。
 * stars は 1〜5 の整数。bearer（ログイン中）がなければ raterToken が必要。
 */
export async function postBookRating({ userid, bookKey, stars, raterToken = null, bearer = null }) {
  if (typeof userid !== 'string' || userid === '') {
    throw new ScrapbookApiError({ message: 'user は必須です' })
  }
  if (typeof bookKey !== 'string' || bookKey === '') {
    throw new ScrapbookApiError({ message: 'book_key は必須です' })
  }
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw new ScrapbookApiError({ message: '評価は 1〜5 の星である必要があります' })
  }
  if (bearer == null && (typeof raterToken !== 'string' || raterToken === '')) {
    throw new ScrapbookApiError({ message: '評価者識別子がありません' })
  }
  const payload = await apiPost('/ratings.php', {
    user: userid,
    book_key: bookKey,
    stars,
    ...(bearer == null && { rater_token: raterToken }),
  }, bearer)
  const rating = payload?.rating
  if (rating == null || typeof rating !== 'object') {
    throw new ScrapbookApiError({ message: '評価の応答形式が不正です' })
  }
  return rating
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
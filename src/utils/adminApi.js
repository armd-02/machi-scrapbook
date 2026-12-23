/**
 * システム管理 API（server/api/admin.php）のフロントエンドクライアント。
 *
 * 全リクエストに Bearer トークン（OpenStreetMap ログイン済みセッション）が必要。
 * 応答の形は server/api/admin.php が正:
 * - GET ?action=me     → { userid, osm_id, is_admin }（非管理者でも 200）
 * - GET ?action=stats  → { totals: { books: {total,public,private}, memos, users },
 *                          users: [...], categories: [...], prefectures: [...] }
 * - GET ?action=guild[&unresolved=1] → { guild_check, facilities, unresolved }
 * - GET ?action=users  → { users: [{ osm_id, display_name }] }
 * - GET ?action=admins → { admins: [{ osm_id, display_name, source, ... }] }
 * - POST ?action=admins { osm_id, display_name? } → { admins }
 * - DELETE ?action=admins&osm_id=N → { admins }
 * - エラー: { error: '<メッセージ>' }（HTTP 非 2xx。403 = 管理者のみ）
 *
 * 通信・応答エラーは scrapbookApi.js の ScrapbookApiError を使う
 * （status に HTTP ステータス。401 = 未認証/期限切れ、403 = 管理者ではない）。
 */

import { ScrapbookApiError, SCRAPBOOK_API_BASE_URL } from './scrapbookApi.js'

const ADMIN_URL = `${SCRAPBOOK_API_BASE_URL}/admin.php`

async function adminRequest(method, query, { bearer = null, body = null } = {}) {
  const qs = query?.toString() ?? ''
  let res
  try {
    res = await fetch(`${ADMIN_URL}${qs ? `?${qs}` : ''}`, {
      method,
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(bearer != null && { Authorization: `Bearer ${bearer}` }),
        ...(body != null && { 'Content-Type': 'application/json' }),
      },
      ...(body != null && { body: JSON.stringify(body) }),
    })
  } catch (err) {
    throw new ScrapbookApiError({
      message: `ネットワークエラー: ${err && err.message ? err.message : err}`,
    })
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

/** 自分の情報と管理者かどうか。非管理者でも 200（is_admin: false）。 */
export async function fetchAdminMe(bearer) {
  const payload = await adminRequest('GET', new URLSearchParams({ action: 'me' }), { bearer })
  if (typeof payload?.userid !== 'string' || !Number.isSafeInteger(payload?.osm_id)
    || typeof payload?.is_admin !== 'boolean') {
    throw new ScrapbookApiError({ message: 'ログイン情報の応答形式が不正です' })
  }
  return payload
}

/** ユーザー一覧（osm_id・表示名）。運用状況の対象選択などに使う。 */
export async function fetchAdminUsers(bearer) {
  const payload = await adminRequest('GET', new URLSearchParams({ action: 'users' }), { bearer })
  if (!Array.isArray(payload?.users) || !payload.users.every((u) => u != null
    && Number.isSafeInteger(u.osm_id) && typeof u.display_name === 'string')) {
    throw new ScrapbookApiError({ message: 'ユーザー一覧の応答形式が不正です' })
  }
  return payload.users
}

/** 集計（冊子・施設カード・ユーザーの合計と、ユーザー別・種別別・都道府県別）。 */
export async function fetchAdminStats(bearer) {
  const payload = await adminRequest('GET', new URLSearchParams({ action: 'stats' }), { bearer })
  const totals = payload?.totals
  if (!totals || typeof totals !== 'object'
    || !totals.books || !Number.isSafeInteger(totals.books.total)
    || !Number.isSafeInteger(totals.books.public) || !Number.isSafeInteger(totals.books.private)
    || !Number.isSafeInteger(totals.memos) || !Number.isSafeInteger(totals.users)) {
    throw new ScrapbookApiError({ message: '集計の応答形式が不正です' })
  }
  if (!Array.isArray(payload.users) || !Array.isArray(payload.categories)
    || !Array.isArray(payload.prefectures)) {
    throw new ScrapbookApiError({ message: '集計の応答形式が不正です' })
  }
  return payload
}

/** local 施設（guild 提示リスト）の一覧。unresolvedOnly で未解決のみ。 */
export async function fetchAdminGuild(bearer, { unresolvedOnly = false } = {}) {
  const params = new URLSearchParams({ action: 'guild' })
  if (unresolvedOnly) params.set('unresolved', '1')
  const payload = await adminRequest('GET', params, { bearer })
  if (!Array.isArray(payload?.facilities) || !Array.isArray(payload?.unresolved)
    || (payload.guild_check !== 'ok' && payload.guild_check !== 'unavailable')) {
    throw new ScrapbookApiError({ message: 'ギルド提示リストの応答形式が不正です' })
  }
  return payload
}

/** 管理者一覧。 */
export async function fetchAdmins(bearer) {
  const payload = await adminRequest('GET', new URLSearchParams({ action: 'admins' }), { bearer })
  if (!Array.isArray(payload?.admins)) {
    throw new ScrapbookApiError({ message: '管理者一覧の応答形式が不正です' })
  }
  return payload.admins
}

/** 管理者を追加する（既存なら冪等に成功）。追加後の一覧を返す。 */
export async function addAdmin(bearer, { osmId, displayName = '' }) {
  if (!Number.isSafeInteger(osmId) || osmId <= 0) {
    throw new ScrapbookApiError({ message: 'OSM ID は正の整数で指定してください' })
  }
  const payload = await adminRequest('POST', new URLSearchParams({ action: 'admins' }), {
    bearer,
    body: { osm_id: osmId, display_name: displayName },
  })
  if (!Array.isArray(payload?.admins)) {
    throw new ScrapbookApiError({ message: '管理者一覧の応答形式が不正です' })
  }
  return payload.admins
}

/** 管理者を削除する（環境変数由来と最後の1人はサーバー側で拒否）。削除後の一覧を返す。 */
export async function removeAdmin(bearer, osmId) {
  if (!Number.isSafeInteger(osmId) || osmId <= 0) {
    throw new ScrapbookApiError({ message: 'osm_id は正の整数で指定してください' })
  }
  const params = new URLSearchParams({ action: 'admins', osm_id: String(osmId) })
  const payload = await adminRequest('DELETE', params, { bearer })
  if (!Array.isArray(payload?.admins)) {
    throw new ScrapbookApiError({ message: '管理者一覧の応答形式が不正です' })
  }
  return payload.admins
}
export async function fetchAdminOperations(bearer, osmId = '') {
  const params = new URLSearchParams({ action: 'operations' })
  if (osmId) params.set('osm_id', osmId)
  const payload = await adminRequest('GET', params, { bearer })
  if (!['activity', 'issues', 'weeks', 'months'].every((key) => Array.isArray(payload?.[key]))) {
    throw new ScrapbookApiError({ message: '運用データの応答形式が不正です' })
  }
  return payload
}

export async function repairAdminMemo(bearer, memoId, issue) {
  const payload = await adminRequest('POST', new URLSearchParams({ action: 'repair' }), {
    bearer,
    body: { memo_id: memoId, issue },
  })
  if (payload?.repaired !== true) {
    throw new ScrapbookApiError({ message: '修整結果の応答形式が不正です' })
  }
}

/**
 * 実績サーバーAPIクライアント（server/api/achievements.php）。Bearer認証必須。
 *
 * - GET:    { achievements: { [id]: { unlockedAt } } } を読む
 * - POST:   { achievements: { ... } } を送り、未登録の実績だけを追加する
 *           （既存の unlockedAt はサーバー側で上書きされない）
 *
 * 共通のレスポンス検証: HTTPエラー・想定外の形式は AchievementApiError。
 * achievements マップ内の不正な項目（空ID・不正な unlockedAt）は無視して続行
 * （サーバーPOSTと同じ寛容な方式）。
 */
import { SCRAPBOOK_API_BASE_URL } from './scrapbookApi'

export const ACHIEVEMENTS_API_URL = `${SCRAPBOOK_API_BASE_URL}/achievements.php`

export class AchievementApiError extends Error {
  constructor(message, status = null) {
    super(message)
    this.name = 'AchievementApiError'
    this.status = status
  }
}

const REQUEST_TIMEOUT_MS = 10000

/** 妥当な ISO 文字列ならそのまま、だめなら null */
function validDate(value) {
  return typeof value === 'string' && value !== '' && Number.isFinite(Date.parse(value)) ? value : null
}

/**
 * { achievements: {...} } レスポンスを { [id]: { unlockedAt } } に正規化する。
 * achievements がオブジェクトでない、また不正な項目は除外（空オブジェクトにはしない）。
 */
function normalizeAchievements(payload) {
  if (payload == null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AchievementApiError('実績データの形式が不正です')
  }
  const raw = payload.achievements
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AchievementApiError('実績データの形式が不正です')
  }
  const out = {}
  for (const [id, entry] of Object.entries(raw)) {
    if (id === '') continue
    const unlockedAt = entry != null && typeof entry === 'object' ? validDate(entry.unlockedAt) : null
    if (unlockedAt !== null) out[id] = { unlockedAt }
  }
  return out
}

/** fetch の例外/タイムアウトを AchievementApiError に包む */
async function request(path, init) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let response
  try {
    response = await fetch(path, { ...init, signal: controller.signal })
  } catch {
    throw new AchievementApiError('サーバーに接続できませんでした')
  } finally {
    clearTimeout(timer)
  }
  let payload = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok) {
    // サーバー由来のエラーメッセージ（認証切れなど）はそのまま出す
    const message = payload != null && typeof payload.error === 'string' && payload.error !== ''
      ? payload.error
      : 'サーバーとの通信に失敗しました'
    throw new AchievementApiError(message, response.status)
  }
  return payload
}

/**
 * サーバーの実績記録を読む。Bearerトークン必須。
 * @param {string} bearer 有効なBearerトークン
 * @returns {Promise<Record<string, { unlockedAt: string }>>}
 */
export async function fetchServerAchievements(bearer) {
  const payload = await request(ACHIEVEMENTS_API_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${bearer}` },
  })
  return normalizeAchievements(payload)
}

/**
 * 新規解放した実績をサーバーへ記録する（未登録の項目だけが追加される）。
 * @param {string} bearer 有効なBearerトークン
 * @param {Record<string, { unlockedAt: string }>} entries 記録する実績
 * @returns {Promise<Record<string, { unlockedAt: string }>>} 追加後のサーバー側マップ
 */
export async function postServerAchievements(bearer, entries) {
  const payload = await request(ACHIEVEMENTS_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ achievements: entries && typeof entries === 'object' ? entries : {} }),
  })
  return normalizeAchievements(payload)
}
/**
 * 実績ストア（サーバーが正・クライアントはキャッシュ）。
 *
 * ログイン中（有効なBearerトークンがある）なら、起動時・ログイン時に
 * refreshAchievementsFromServer() で GET してサーバーの実績記録を読み、
 * 新たに解放された実績を recordAchievement() / deriveAchievements() で
 * POST して記録する。未ログイン時は実績を付けない（記録しない・一覧は空）。
 * localStorage は使わない（旧キー machi-achievements-v1 の記録も移行しない）。
 *
 * 状態（getAchievementState）:
 *   status: 'logged-out' | 'loading' | 'ready' | 'error'
 *   records: { [id]: { unlockedAt } }（logged-out / error のときは空）
 *   error: インライン表示用的なメッセージ（error のときだけ）
 *
 * サーバー取得に失敗したときは一覧を空表示＋インラインエラーにする。
 * 取得失敗（error）中は記録もしない（再読込でサーバーの状態と整合させるため）。
 */
import { getActiveBearerToken } from './cmmOsmSession'
import { deriveCandidates, validDate } from './achievements'
import { fetchServerAchievements, postServerAchievements } from './achievementApi'

export const ACHIEVEMENT_FETCH_ERROR_MESSAGE = '実績の読み込みに失敗しました。時間をおいてもう一度お試しください。'

let state = { status: 'loading', records: {}, error: null }
const listeners = new Set()

function setState(next) {
  state = next
  for (const listener of listeners) listener(state)
}

/** ストア購読（useSyncExternalStore 用）。解除関数を返す */
export function subscribeAchievements(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 現在の状態スナップショット */
export function getAchievementState() {
  return state
}

/** テスト用: 状態を初期に戻す */
export function resetAchievementStore() {
  setState({ status: 'loading', records: {}, error: null })
}

/**
 * サーバーから実績記録を読み込む（起動時・ログイン時に呼ぶ）。
 * 未ログインなら logged-out にして false、取得失敗なら error（空記録）で false、
 * 成功なら ready で true を返す。
 * @returns {Promise<boolean>} 取得に成功した場合 true
 */
export async function refreshAchievementsFromServer() {
  let bearer = null
  try {
    bearer = getActiveBearerToken()
  } catch {
    bearer = null
  }
  if (bearer == null) {
    setState({ status: 'logged-out', records: {}, error: null })
    return false
  }
  setState({ status: 'loading', records: {}, error: null })
  try {
    const records = await fetchServerAchievements(bearer)
    setState({ status: 'ready', records, error: null })
    return true
  } catch {
    // 取得失敗: 一覧は空表示＋インラインエラー（内部用語は出さない）
    setState({ status: 'error', records: {}, error: ACHIEVEMENT_FETCH_ERROR_MESSAGE })
    return false
  }
}

/** 記録してよいか（ログイン済みでサーバー記録を読み込めているか） */
function canRecord() {
  return state.status === 'ready'
}

/** 新規解放した実績を POSTする（失敗しても黙って無視。次回変更時に再判定される） */
function postNewAchievements(entries) {
  let bearer = null
  try {
    bearer = getActiveBearerToken()
  } catch {
    bearer = null
  }
  if (bearer == null) return
  postServerAchievements(bearer, entries).catch(() => {
    // 記録の失敗は表示しない（サーバーが正なので、次回起動時の再判定で拾える）
  })
}

/**
 * 実績を1件記録する（操作側からの明示的な記録用。ハード削除など、
 * データに残らない操作の補完）。
 *
 * - 未ログイン・取得失敗中は記録しない（false）
 * - id が空でない文字列でない場合は何もしない（false）
 * - 既に記録済みの実績は上書きしない（false）
 * - unlockedAt（ISO文字列）が妥当でなければ現在時刻を入れる
 * @returns {boolean} 実際に新規記録できた場合 true
 */
export function recordAchievement(id, unlockedAt) {
  if (typeof id !== 'string' || id === '') return false
  if (!canRecord()) return false
  if (Object.prototype.hasOwnProperty.call(state.records, id)) return false
  const entry = { unlockedAt: validDate(unlockedAt) || new Date().toISOString() }
  setState({ ...state, records: { ...state.records, [id]: entry } })
  postNewAchievements({ [id]: entry })
  return true
}

/**
 * 既存データ（スクラップブック・冊子）から遡及して、新たに解放された実績を
 * 記録する（サーバーへPOST）。
 *
 * - 解放された実績は unlockedAt に根拠データの日付（addedAt / createdAt /
 *   deletedAt 等）があればそれ、なければ現在時刻を入れる
 * - 既に記録済みの実績は上書きしない（既存の unlockedAt を保持）
 * - 未ログイン・取得失敗中は記録しない（{} を返す）
 * - memoItems / books が配列でない（省略含む）場合、その側の判定は行わない
 *   （例: メモの変更だけでは冊子系の実績は判定しない）
 *
 * @param {{ memoItems?: Array, books?: Array }} data
 * @returns {Record<string, string>} 今回 newly 解放された { id: unlockedAt }（無ければ {}）
 */
export function deriveAchievements({ memoItems, books } = {}) {
  if (!canRecord()) return {}
  const candidates = deriveCandidates({ memoItems, books })
  if (candidates.length === 0) return {}
  const now = new Date().toISOString()
  const entries = {}
  const newly = {}
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(state.records, candidate.id)) continue
    const unlockedAt = validDate(candidate.unlockedAt) || now
    entries[candidate.id] = { unlockedAt }
    newly[candidate.id] = unlockedAt
  }
  if (Object.keys(entries).length === 0) return {}
  setState({ ...state, records: { ...state.records, ...entries } })
  postNewAchievements(entries)
  return newly
}
/**
 * OSM側で消えた施設の検知（起動時のバックグラウンド処理）。
 *
 * メモ帳の施設（node/way/relation）が OpenStreetMap 側で削除されたか、
 * Overpass（armd-01）の ID 一括クエリ（bbox なし）でまとめて確認する。
 * 消えていた施設にはメモのアイテムに osmDeletedAt（ISO 文字列）を付け、
 * メモ帳カードに「OpenStreetMapから削除された可能性があります」の表示を出す
 * （自動でのメモ削除はしない）。再度存在が確認されたら osmDeletedAt を外す。
 *
 * 重くならないための制限:
 * - 確認間隔: 前回チェックから PRESENCE_CHECK_INTERVAL_MS（1日）未満なら実行しない
 * - 件数上限: 1回のチェックで確認するのは PRESENCE_CHECK_MAX_ITEMS 件まで
 *   （追加が古い順。超過分は次回チェックに回す）
 * - ローカル施設（type: 'local'）とごみ箱（deletedAt 付き）は対象外
 *
 * 失敗時（ネットワークエラー・非2xx・エラー応答・タイムアウト）は
 * 静かに諦める（チェック時刻を記録しないため、次回の起動で再試行される）。
 */
import { memochoKeyOf, isLocalFacility } from './memocho'
import { getMemochoStoreItems, replaceMemochoStore } from '../hooks/useMemocho'
import { getOverpassUrl, APP_CONFIG } from '../config'

/** 前回チェック時刻（Unix ミリ秒）の保存キー */
export const MEMOCHO_PRESENCE_CHECKED_AT_KEY = 'machi-memocho-presence-checked-at-v1'

/** 確認間隔（この時間未満なら実行しない） */
export const PRESENCE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/** 1回のチェックで確認する上限件数 */
export const PRESENCE_CHECK_MAX_ITEMS = 200

/** クエリ実行のクライアント側タイムアウト */
const PRESENCE_QUERY_TIMEOUT_MS = 30000

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

/** 前回チェック時刻（Unixミリ秒）を読み出す。未保存・不正なら null */
export function loadPresenceCheckedAt(storage) {
  const store = storage ?? defaultStorage()
  try {
    const raw = store?.getItem(MEMOCHO_PRESENCE_CHECKED_AT_KEY)
    if (raw == null) return null
    const value = JSON.parse(raw)
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

/** 前回チェック時刻（Unixミリ秒）を保存する */
export function savePresenceCheckedAt(value, storage) {
  const store = storage ?? defaultStorage()
  try {
    store?.setItem(MEMOCHO_PRESENCE_CHECKED_AT_KEY, JSON.stringify(value))
  } catch {
    // 保存失敗は無視（次回チェックできる）
  }
}

/**
 * チェックの実行タイミングかを判定する。
 * 未チェック（lastCheckedAt が不正・null）なら実行する。
 */
export function isPresenceCheckDue(lastCheckedAt, now) {
  if (typeof lastCheckedAt !== 'number' || !Number.isFinite(lastCheckedAt)) return true
  return now - lastCheckedAt >= PRESENCE_CHECK_INTERVAL_MS
}

/**
 * 確認対象（OSM施設でアクティブなメモ）を抽出する。
 * - ローカル施設（type: 'local'）は対象外
 * - ごみ箱（deletedAt 付き）は対象外
 * - 同じ施設（キー一致）が複数冊子にあっても1件として扱う
 * - 追加が古い順（addedAt 昇順）に max 件まで（超過分は次回に回す）
 */
export function selectPresenceTargets(items, { max = PRESENCE_CHECK_MAX_ITEMS } = {}) {
  const list = Array.isArray(items) ? items : []
  const seen = new Set()
  const targets = []
  for (const item of list) {
    if (item == null || typeof item !== 'object' || Array.isArray(item)) continue
    if (isLocalFacility(item)) continue
    if (item.deletedAt) continue
    if (!['node', 'way', 'relation'].includes(item.type)) continue
    if (typeof item.id !== 'number' || !Number.isFinite(item.id)) continue
    const key = memochoKeyOf(item)
    if (seen.has(key)) continue
    seen.add(key)
    targets.push(item)
  }
  targets.sort((a, b) => String(a.addedAt ?? '').localeCompare(String(b.addedAt ?? '')))
  return targets.slice(0, max)
}

/**
 * ID 一括クエリを生成する（bbox なし全国・ID指定のみ）。
 * armd-01 の span 制限は bbox 指定時のみであり、ID クエリは制限の対象外。
 */
export function buildPresenceQuery(targets) {
  const selectors = []
  for (const type of ['node', 'way', 'relation']) {
    const ids = targets.filter((item) => item.type === type).map((item) => item.id)
    if (ids.length > 0) selectors.push(`${type}(id:${ids.join(',')});`)
  }
  return `[out:json][timeout:25];(${selectors.join('')});out ids;`
}

/**
 * Overpass応答から「存在が確認できた」キー（type/id）の集合を作る。
 * 不正な要素は無視する。
 */
export function parseExistingIds(data) {
  const set = new Set()
  const elements = Array.isArray(data?.elements) ? data.elements : []
  for (const el of elements) {
    if (el == null || typeof el !== 'object') continue
    if (typeof el.type !== 'string' || typeof el.id !== 'number' || !Number.isFinite(el.id)) continue
    set.add(`${el.type}/${el.id}`)
  }
  return set
}

/** 存在が確認できなかったキー（消えた可能性）を返す */
export function computeMissingKeys(targets, existingIds) {
  return targets.filter((item) => !existingIds.has(memochoKeyOf(item))).map((item) => memochoKeyOf(item))
}

/**
 * チェック結果をアイテム配列へ反映した新しい配列を返す。
 * - missingKeys のキーを持つアイテムに osmDeletedAt = checkedAt を付ける
 *   （既に付いていれば変更しない＝初回検知時刻を維持）
 * - presentKeys のキーで osmDeletedAt が付いているアイテムは外す（復活）
 * - 変更がなければ配列をそのまま返す（参照同一）
 */
export function markPresence(items, { missingKeys, presentKeys, checkedAt }) {
  const missing = new Set(Array.isArray(missingKeys) ? missingKeys : [])
  const present = new Set(Array.isArray(presentKeys) ? presentKeys : [])
  let changed = false
  const next = (Array.isArray(items) ? items : []).map((item) => {
    if (item == null || typeof item !== 'object' || Array.isArray(item)) return item
    const key = memochoKeyOf(item)
    if (missing.has(key)) {
      if (typeof item.osmDeletedAt !== 'string' || item.osmDeletedAt === '') {
        changed = true
        return { ...item, osmDeletedAt: checkedAt }
      }
    } else if (present.has(key) && typeof item.osmDeletedAt === 'string' && item.osmDeletedAt !== '') {
      changed = true
      const { osmDeletedAt: _removed, ...rest } = item
      return rest
    }
    return item
  })
  return changed ? next : items
}

/**
 * 起動時のチェック実行（App.jsx から呼ぶ）。
 * deps で fetch・エンドポイント・時刻・ストア入出力を差し替えられる
 * （テストはネットワークに触れずに検証する）。
 *
 * @returns {Promise<{ran: boolean, checked?: number, missing?: number}>}
 */
export async function runMemochoPresenceCheck(deps = {}) {
  const {
    fetchImpl,
    endpoint = APP_CONFIG.overpassEndpoint,
    now = Date.now(),
    storage,
    loadItems = getMemochoStoreItems,
    saveItems = replaceMemochoStore,
  } = deps
  try {
    if (!isPresenceCheckDue(loadPresenceCheckedAt(storage), now)) return { ran: false }
    const targets = selectPresenceTargets(loadItems())
    if (targets.length === 0) return { ran: false, checked: 0 }

    const query = buildPresenceQuery(targets)
    const doFetch = fetchImpl ?? ((url, init) => globalThis.fetch(url, init))
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), PRESENCE_QUERY_TIMEOUT_MS) : null
    let response
    try {
      response = await doFetch(getOverpassUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        ...(controller ? { signal: controller.signal } : {}),
      })
    } finally {
      if (timer) clearTimeout(timer)
    }
    // 失敗時は静かに諦める（チェック時刻を記録せず、次回起動で再試行）
    if (!response || response.ok !== true) return { ran: false }
    const data = await response.json()
    if (data == null || data.error != null || !Array.isArray(data.elements)) return { ran: false }

    const existingIds = parseExistingIds(data)
    const missingKeys = computeMissingKeys(targets, existingIds)
    const presentKeys = targets.map((item) => memochoKeyOf(item))
    const current = loadItems()
    const next = markPresence(current, {
      missingKeys,
      presentKeys,
      checkedAt: new Date(now).toISOString(),
    })
    if (next !== current) saveItems(next)
    savePresenceCheckedAt(now, storage)
    return { ran: true, checked: targets.length, missing: missingKeys.length }
  } catch {
    // ネットワークエラー・タイムアウト・不正応答は静かに諦める
    return { ran: false }
  }
}

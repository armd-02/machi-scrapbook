/**
 * 付け替え通知ストア（Issue #77 第3段階-3）
 *
 * ギルド結果照会（sweepGuildResolutions）が実際にローカル施設を
 * 付け替えたとき、その施設ごとの通知記録をここへ追記する。
 * メモ帳画面を開いたとき未表示の記録があればバナーを出し、
 * 閉じたら記録を破棄する（再表示しない）。
 *
 * - 記録は「施設名（付け替え時点のローカル施設名）」と
 *   「新しいキー（例 node/14465287286）」を持つ
 * - 競合で付け替えなかったもの・照会しただけ（移行なし）は記録しない
 * - アプリ内のバナーのみで使う（OS の通知・Notification API は使わない）
 */

export const MIGRATION_NOTICES_STORAGE_KEY = 'machi-migration-notices-v1'

function readRaw() {
  try {
    const raw = localStorage.getItem(MIGRATION_NOTICES_STORAGE_KEY)
    if (raw == null) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeRaw(list) {
  localStorage.setItem(MIGRATION_NOTICES_STORAGE_KEY, JSON.stringify(list))
}

/**
 * 通知記録を読み込む（不正な形式は除外して配列で返す）。
 * @returns {Array<{name: string, key: string, recordedAt: string}>}
 */
export function loadMigrationNotices() {
  return readRaw().filter(
    (n) =>
      n != null &&
      typeof n === 'object' &&
      typeof n.name === 'string' &&
      typeof n.key === 'string' &&
      n.key !== '',
  )
}

/**
 * 付け替えの通知記録を1件追記する。
 * @param {string} name 付け替え時点のローカル施設名（空でも可）
 * @param {string} key 付け替え後の新しいキー（例 'node/14465287286'）
 */
export function recordMigrationNotice(name, key) {
  if (typeof name !== 'string' || typeof key !== 'string' || key === '') return
  const list = readRaw()
  list.push({ name, key, recordedAt: new Date().toISOString() })
  writeRaw(list)
}

/**
 * 通知記録をすべて破棄する（バナーを閉じて表示・確認が済んだとき用）。
 */
export function dismissMigrationNotices() {
  localStorage.removeItem(MIGRATION_NOTICES_STORAGE_KEY)
}
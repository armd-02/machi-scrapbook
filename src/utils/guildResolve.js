/**
 * ギルド結果照会スイープ（Issue #77 第3段階-1）。
 *
 * ギルド側でマッピングが確定すると、結果照会 API（resolveGuildMappings）で
 * 「UUID → 本物の OSM 型＋ID」の対応が引ける。起動時に1回、未確定のままの
 * ローカル施設とリンク記録のキーを照会し、確定済みの対応を
 * メモ帳アイテムへ移行する（専用 UI はない。失敗・未確定では何も変えない）。
 *
 * - sweepGuildResolutions(): 照会して確定分をメモ帳へ適用する。
 *   移行したアイテムの件数を返す。失敗時は 0（何も変えない）
 */
import { resolveGuildMappings } from './guildApi.js'
import { getSubmissionLink, loadSubmissionLinks, saveSubmissionLink } from './guildSubmissionStore.js'
import { isLocalFacility, migrateLocalFacility } from './memocho.js'
import { getMemochoStoreItems, replaceMemochoStore } from '../hooks/useMemocho.js'
import { recordMigrationNotice } from './migrationNotices.js'

/** 正の十進文字列か（照会応答の osm_id / version と同じ形式） */
const POSITIVE_DECIMAL = /^[1-9][0-9]*$/

/**
 * 照会対象の UUID を集める（重複を除いて初出順に保つ）。
 *
 * - メモ帳の全ローカル施設の id（全冊子・ごみ箱含む）
 * - guildSubmissionStore のリンク記録のキー全件（送付済み・対応待ちの両方）
 * @returns {string[]}
 */
function collectQueryTargets() {
  const seen = new Set()
  const ids = []
  const add = (id) => {
    if (typeof id === 'string' && id !== '' && !seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  for (const item of getMemochoStoreItems()) {
    if (isLocalFacility(item)) add(item.id)
  }
  for (const key of Object.keys(loadSubmissionLinks())) {
    add(key)
  }
  return ids
}

/**
 * リンク記録に保存済みの対応より版が新しい場合だけ true。
 * 保存済み版が無い（不正形式も含む）場合は処理する。同版・旧版は無視する。
 */
function shouldApply(link, version) {
  const saved = link != null ? link.version : null
  if (typeof saved !== 'string' || !POSITIVE_DECIMAL.test(saved)) return true
  // version は正の十進文字列。比較は数値として行う（BigInt。桁溢れに安全）
  return BigInt(version) > BigInt(saved)
}

/**
 * 起動時の照会スイープ。照会して確定済みの対応をメモ帳アイテムへ移行する。
 *
 * - 照会対象: メモ帳のローカル施設の UUID（ごみ箱含む）＋リンク記録のキー全件
 * - 照会失敗（null）なら何もせず終了（空配列＝全件未確定とは区別する）
 * - 各対応は、リンク記録に保存済みの対応より版が新しい場合だけ処理する
 *   （同版・旧版は無視。保存済みが無い場合は処理する）
 * - 適用は useMemocho のモジュールストア経由（replaceMemochoStore）で、
 *   localStorage へ保存され購読者へ通知される形にする
 * - 確定した対応はリンク記録に {osmType, osmId, version, status: 'completed'} を
 *   保存する（既存フィールドを使う。リンク記録自体は削除しない＝由来として保持）。
 *   競合で付け替えられなかったアイテムがあっても対応の保存はする
 *   （アイテム側はローカルのまま残る）
 * - 実際に付け替えた施設は通知ストア（migrationNotices.js）へ
 *   「施設名（付け替え時点のローカル名）＋新しいキー」を記録する
 *   （(#77 第3段階-3) メモ帳画面のバナー用。競合・移行なしでは記録しない）
 * - 未確定・失敗・不正な応答で既存データを消したり巻き戻したりしない
 *
 * @returns {Promise<number>} 移行したアイテムの件数（失敗時・対象なしは 0）
 */
export async function sweepGuildResolutions() {
  const targets = collectQueryTargets()
  if (targets.length === 0) return 0

  const mappings = await resolveGuildMappings(targets)
  if (mappings == null) return 0

  let migratedTotal = 0
  for (const mapping of mappings) {
    const link = getSubmissionLink(mapping.external_id)
    if (!shouldApply(link, mapping.version)) continue

    // ストア経由で付け替え（唯一の正は storeItems。保存は replaceMemochoStore が担う）
    const current = getMemochoStoreItems()
    const { items: next, migratedCount } = migrateLocalFacility(
      current,
      mapping.external_id,
      mapping.osm_type,
      mapping.osm_id,
    )
    if (next !== current) replaceMemochoStore(next)
    migratedTotal += migratedCount

    // (#77 第3段階-3) 実際に付け替えたときだけ通知記録を残す
    // （競合で付け替えなかったものは migratedCount に入らない）
    if (migratedCount > 0) {
      const source = current.find(
        (it) => it != null && it.type === 'local' && it.id === mapping.external_id,
      )
      const name =
        typeof source?.name === 'string' && source.name !== ''
          ? source.name
          : typeof source?.tags?.name === 'string' && source.tags.name !== ''
            ? source.tags.name
            : ''
      recordMigrationNotice(name, `${mapping.osm_type}/${mapping.osm_id}`)
    }

    // リンク記録へ確定した対応を保存する（既存フィールドを使う。
    // 記録自体は削除せず、submissionId などは引き継いで由来として残す）
    saveSubmissionLink(mapping.external_id, {
      ...link,
      osmType: mapping.osm_type,
      osmId: mapping.osm_id,
      version: mapping.version,
      status: 'completed',
    })
  }
  return migratedTotal
}
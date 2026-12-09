/**
 * ローカル施設（手動追加）のギルド送信（Issue #77 第2段階・送信ピース）。
 *
 * 役割は「管理兼用ID（UUID）付与」と「APIによるマッパーズギルドへのデータ送信」のみ。
 * 送信したことの表示はしない（画面変更なし）。失敗は黙って未送信のままにし、
 * 起動時のスイープで再試行する（リトライループは作らない）。
 *
 * - submitLocalFacility(facility): 1件のローカル施設を送信し、成功時に
 *   ギルド申請記録（施設UUID → submission_id / 送信日時）に保存する
 * - sweepUnsentLocalFacilities(): メモ帳の全ローカル施設のうち、送信記録が
 *   無いものを順に送信する（起動時に呼ぶ）。送信できた件数を返す
 */
import { isLocalFacility, loadMemocho } from './memocho.js'
import { submitLocalFacilityIntake } from './guildApi.js'
import { getSubmissionLink, saveSubmissionLink } from './guildSubmissionStore.js'
import { executeOverpassQuery } from './overpass.js'
import { findOsmMatchForLocal, MATCH_RADIUS_KM } from './localOsmMatch.js'

// 送信前チェックの半径（m）。findOsmMatchForLocal の MATCH_RADIUS_KM と同じ距離
const PRECHECK_RADIUS_M = Math.round(MATCH_RADIUS_KM * 1000)

/**
 * (#77 第3段階-2) ローカル施設の座標周辺（半径 150m）に名前付きの施設が
 * 既に登録されていないかを Overpass で確認する。
 *
 * - 一致する施設があれば true（＝送信しない。findOsmMatchForLocal の照合）
 * - 確認の失敗（通信エラー等）は false を返し、従来どおり送信する
 *   （チェック失敗で送信を止めない）
 *
 * @param {{lat: number, lon: number}} facility
 * @returns {Promise<boolean>}
 */
async function hasOsmMatchNear(facility) {
  try {
    const query =
      `[out:json][timeout:25];(` +
      `nwr["name"](around:${PRECHECK_RADIUS_M},${facility.lat},${facility.lon});` +
      `);out center;`
    const { results } = await executeOverpassQuery(query)
    return findOsmMatchForLocal(facility, results) != null
  } catch {
    // 確認失敗時は「一致なし」として扱う（従来どおり送信する）
    return false
  }
}

/**
 * 1件のローカル施設を送信し、成功時に記録する。
 *
 * - ローカル施設でない場合は送信しない（null を返す）
 * - 施設名が空の施設は送信しない（submitLocalFacilityIntake 側で null）
 * - 送信成功時は submission_id を guildSubmissionStore に記録する（認証情報は含めない）
 * - 失敗（ネットワーク・4xx・5xx）は null を返し、記録はしない
 *
 * @param {{type: 'local', id: string, name?: string, lat: number, lon: number, tags?: object}} facility
 * @returns {Promise<{submission_id: number}|null>}
 */
export async function submitLocalFacility(facility) {
  if (!isLocalFacility(facility)) return null
  const result = await submitLocalFacilityIntake(facility)
  if (result != null && typeof result.submission_id === 'number' && Number.isFinite(result.submission_id)) {
    saveSubmissionLink(facility.id, { submissionId: result.submission_id })
  }
  return result
}

/**
 * メモ帳の全ローカル施設のうち、送信記録がないものを順に送信する（起動時スイープ）。
 *
 * - ローカル施設以外（OSM 地物）は対象外
 * - 施設名が空の施設は送信しない
 * - 送信記録（submission_id）がある施設は再送信しない（サーバー側も冪等）
 * - 座標周辺（半径 150m）に既に一致する施設がある場合は送信しない
 *   （(#77 第3段階-2) 確認の失敗時は送信する。記録も作らないため
 *   次回起動時も同じ判定になる）
 * - 失敗した施設は記録されず、次の起動時に再試行される
 *
 * @returns {Promise<number>} 実際に送信できた件数
 */
export async function sweepUnsentLocalFacilities() {
  let sent = 0
  for (const item of loadMemocho()) {
    if (!isLocalFacility(item)) continue
    if (typeof item.name !== 'string' || item.name === '') continue
    const link = getSubmissionLink(item.id)
    if (link != null && link.submissionId != null) continue
    // (#77 第3段階-2) 既に地図へ登録済みの施設は送信しない
    if (Number.isFinite(item.lat) && Number.isFinite(item.lon)) {
      if (await hasOsmMatchNear(item)) continue
    }
    const result = await submitLocalFacility(item)
    if (result != null) sent += 1
  }
  return sent
}

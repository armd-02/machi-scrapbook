/**
 * バリアフリー検索 — データの充実度集計
 *
 * バリアフリー検索の正規化済み結果（bf フィールド付き、toStandardResults の出力）から、
 * 点字ブロック等のバリアフリー情報がどれだけ登録されているかを集計する。
 * 目的は登録状況を可視化し、データの充実（例: StepBy での点字情報追加）を促すこと。
 *
 * 純粋関数で、フィルタ適用前の results 全体を対象に集計する。
 * 集計対象の仕分けは bf.kind（'way' / 'node'）で行う（barrierFreeGeoJSON.js と同じ）。
 * ノードの役割判定は barrierFreeGeoJSON.js の roleOf を再利用する。
 */

import { roleOf } from './barrierFreeGeoJSON'
import { barrierFreeGroup, isFootwayWay } from './barrierFreeResults'
import { wheelchairState } from './accessibility'

/**
 * バリアフリー検索結果の「データの充実度」を集計する。
 *
 * @param {Array} results - toStandardResults の出力（bf フィールド付き結果の配列）
 * @returns {{
 *   ways:number, yes:number, no:number, unknown:number,
 *   totalLengthM:number, yesLengthM:number,
 *   signals:number, kerbs:number,
 *   facilityTotal:number, facilityYes:number, facilityLimited:number,
 *   facilityNo:number, facilityUnknown:number
 * }}
 *
 * - 歩道・歩行者用通路（bf.kind === 'way' かつ highway=footway / highway=path）:
 *   - ways: 歩道・歩行者用通路の総数
 *   - yes: tactile === 'yes' の件数
 *   - no:  tactile === 'no' の件数
 *   - unknown: tactile が 'yes'/'no' 以外（null・未記録）の件数
 *   - totalLengthM: lengthM が数値の歩道・歩行者用通路の延長合計
 *   - yesLengthM: tactile === 'yes' かつ lengthM が数値の歩道・歩行者用通路の延長合計
 * - ノード（bf.kind === 'node'）の roleOf による内訳:
 *   - signals: role が 'signal' か 'kerb+signal' のノード数（音声・振動案内信号）
 *   - kerbs:   role が 'kerb' か 'kerb+signal' のノード数（縁石）
 * - 対応施設グループ（barrierFreeGroup が 'facility'）の wheelchair 登録状況（#70）:
 *   - facilityTotal:   対応施設グループの件数
 *   - facilityYes:     wheelchair の状態が 'yes'（designated 含む）の件数
 *   - facilityLimited: wheelchair の状態が 'limited' の件数
 *   - facilityNo:      wheelchair の状態が 'no' の件数
 *   - facilityUnknown: wheelchair タグが未登録の件数
 *   （bf を持つバリアフリー結果のみを対象に集計する: way / node / relation）
 *
 * results が空・null・undefined の場合は全て 0 を返す。
 */
export function summarizeBarrierFree(results) {
  const summary = {
    ways: 0, yes: 0, no: 0, unknown: 0,
    totalLengthM: 0, yesLengthM: 0,
    signals: 0, kerbs: 0,
    facilityTotal: 0, facilityYes: 0, facilityLimited: 0, facilityNo: 0, facilityUnknown: 0
  }
  if (!Array.isArray(results)) return summary

  for (const r of results) {
    if (!r || typeof r !== 'object') continue
    const bf = r.bf || {}
    const tags = r.tags || {}

    // (#70) 歩道の集計は歩道・歩行者用通路に限定（エレベーター・階段・トイレ・
    // 車椅子用駐車スペース・スロープ等の way は分母・分子の両方に含めない）
    if (bf.kind === 'way' && isFootwayWay(r)) {
      summary.ways += 1
      if (bf.tactile === 'yes') {
        summary.yes += 1
        if (typeof bf.lengthM === 'number') summary.yesLengthM += bf.lengthM
      } else if (bf.tactile === 'no') {
        summary.no += 1
      } else {
        // 'yes'/'no' 以外（null・undefined・その他）は未記録扱い
        summary.unknown += 1
      }
      if (typeof bf.lengthM === 'number') summary.totalLengthM += bf.lengthM
    } else if (bf.kind === 'node') {
      const role = roleOf(r)
      if (role === 'signal' || role === 'kerb+signal') summary.signals += 1
      if (role === 'kerb' || role === 'kerb+signal') summary.kerbs += 1
    }

    // (#70) 対応施設グループの wheelchair 登録状況（bf を持つバリアフリー結果のみ）
    if ((bf.kind === 'way' || bf.kind === 'node' || bf.kind === 'relation') && barrierFreeGroup(r) === 'facility') {
      summary.facilityTotal += 1
      const state = wheelchairState(tags)
      if (state === 'yes') summary.facilityYes += 1
      else if (state === 'limited') summary.facilityLimited += 1
      else if (state === 'no') summary.facilityNo += 1
      else summary.facilityUnknown += 1
    }
  }
  return summary
}

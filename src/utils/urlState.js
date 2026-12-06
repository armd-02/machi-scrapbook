/**
 * 検索条件のURLエンコード/デコード
 *
 * 検索条件の共有URLは「検索を共有」ボタンにより生成されていたが、
 * 共有機能の撤去により URL への検索条件書き出し（encodeStateToURL /
 * generateShareURL）と、それに基づく検索状態の復元（URLパラメータからの
 * state 復元）を削除した。
 *
 * 残っているのは「画面（view パラメータ）」のみ:
 * - 画面切替（ブックマーク・戻る／進む）はセッション中に pushState で
 *   view パラメータを更新する（共有と無関係）。
 * - URL の view パラメータから画面を復元する。
 *
 * (#80) view パラメータ値の正規化。有効な画面名を返し、それ以外は null。
 */

/**
 * (#80) ブックマーク可能な画面（トップ / 一覧 / メモ帳 / その他）
 *
 * URLの view パラメータとしてエンコードする。'top'（一般トップ）が既定値
 * なので、'top' は URL に書き込まない（パラメータ省略＝トップ）。
 */
export const SCREENS = ['top', 'list', 'memo', 'other']

/**
 * (#80) view パラメータ値の正規化。有効な画面名を返し、それ以外は null。
 */
export function normalizeScreen(v) {
  return SCREENS.includes(v) ? v : null
}

const VIEW_PARAM = 'view'

/**
 * URL query stringから画面（view パラメータ）を復元
 *
 * 検索条件の復元は共有機能で削除済み。ここでは view パラメータのみを
 * 扱う（shn / appv 等の不明なパラメータは無視する）。
 * @returns {object|null} 画面が復元できれば { screen }, それなら null
 */
export function decodeURLToState(searchParams) {
  if (!searchParams) return null

  const params = new URLSearchParams(searchParams)
  const view = normalizeScreen(params.get(VIEW_PARAM))
  if (!view) return null

  return { screen: view }
}

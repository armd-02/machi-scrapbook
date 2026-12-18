/**
 * (card-corner-icons) 施設カード右下の設備アイコン用の純粋関数。
 *
 * 施設カード（MobileFacilityCard）と公開マップの施設行（PublicMapRow）の
 * 右下に、登録済みタグから設備アイコンを並べる。判定は既存のユーティリティを
 * そのまま再利用する:
 *   - 車椅子: wheelchairState（accessibility.js の4状態判定）
 *       yes（yes/designated）→ ♿ 緑系 / limited → ♿ amber系（区別表示）
 *       / no → ♿ 赤系（不可と分かる表示）/ 未登録（unknown）→ 出さない
 *       （「車いす情報なし（不明）」を出さない既存方針どおり）
 *   - Wi-Fi: wifiStatus（powerWifi.js・internet_access タグ）
 *       あり（'yes'）→ 📶 緑系。なし・未登録は出さない
 *   - 電源: powerStatus（powerWifi.js・power_supply / socket 系キー）
 *       あり（'yes'）→ ⚡ 緑系。なし・未登録は出さない
 *
 * アイコンは既存の表示で使っている絵文字（♿ 📶 ⚡）を使う。
 * トーンは 'yes' / 'limited' / 'no' の3種（表示側の背景色分け用）。
 */
import { wheelchairState } from './accessibility'
import { powerWifiStatus } from './powerWifi'

/**
 * @param {object|null|undefined} tags OSM タグ
 * @returns {Array<{key: string, icon: string, label: string, tone: 'yes'|'limited'|'no'}>}
 *          表示するアイコンの配列（並び順: 車椅子 → Wi-Fi → 電源）。
 *          該当なしは空配列。
 */
export function cornerAmenityIcons(tags) {
  const icons = []
  const wc = wheelchairState(tags)
  if (wc === 'yes') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子対応', tone: 'yes' })
  } else if (wc === 'limited') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子一部対応（条件付き）', tone: 'limited' })
  } else if (wc === 'no') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子非対応', tone: 'no' })
  }
  const { wifi, power } = powerWifiStatus(tags || {})
  if (wifi === 'yes') {
    icons.push({ key: 'wifi', icon: '📶', label: 'Wi-Fi対応', tone: 'yes' })
  }
  if (power === 'yes') {
    icons.push({ key: 'power', icon: '⚡', label: '電源あり', tone: 'yes' })
  }
  return icons
}
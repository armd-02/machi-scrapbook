/**
 * (card-corner-icons) 施設カード右下の設備アイコン用の純粋関数。
 *
 * 施設カード（MobileFacilityCard）と公開マップの施設行（PublicMapRow）の
 * 右下に、登録済みタグから設備アイコンを並べる。判定は既存のユーティリティを
 * そのまま再利用する:
 *   - 車椅子: wheelchairState（accessibility.js の4状態判定）
 *       yes（yes/designated）→ ♿ 緑系（文字「対応」）
 *       / limited → ♿ amber系（文字「一部」・条件付きと分かる表示）
 *       / no・未登録（unknown）→ 出さない
 *       （design-p3: 設備チップは「あり」だけを出す方針に統一。
 *       車椅子だけ「非対応」を出すのは Wi-Fi・電源と不統一のため廃止）
 *   - Wi-Fi: wifiStatus（powerWifi.js・internet_access タグ）
 *       あり（'yes'）→ 📶 緑系（文字「あり」）。なし・未登録は出さない
 *   - 電源: powerStatus（powerWifi.js・power_supply / socket 系キー）
 *       あり（'yes'）→ ⚡ 緑系（文字「あり」）。なし・未登録は出さない
 *
 * アイコンは既存の表示で使っている絵文字（♿ 📶 ⚡）を使う。
 * 色だけに頼らないため、各チップに意味を表す文字（text）を添える
 * （表示側は アイコン＋text のピルで描画する）。
 * トーンは 'yes' / 'limited' の2種（表示側の背景色分け用）。
 */
import { wheelchairState } from './accessibility'
import { powerWifiStatus } from './powerWifi'

/**
 * @param {object|null|undefined} tags OSM タグ
 * @returns {Array<{key: string, icon: string, label: string, text: string, tone: 'yes'|'limited'}>}
 *          表示するアイコンの配列（並び順: 車椅子 → Wi-Fi → 電源）。
 *          text は色だけに頼らないための意味文字（表示側の文字バッジ）。
 *          該当なしは空配列。
 */
export function cornerAmenityIcons(tags) {
  const icons = []
  const wc = wheelchairState(tags)
  if (wc === 'yes') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子対応', text: '対応', tone: 'yes' })
  } else if (wc === 'limited') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子一部対応（条件付き）', text: '一部', tone: 'limited' })
  }
  // wheelchair=no は出さない（「あり」だけを出す方針に統一・design-p3）
  const { wifi, power } = powerWifiStatus(tags || {})
  if (wifi === 'yes') {
    icons.push({ key: 'wifi', icon: '📶', label: 'Wi-Fi対応', text: 'あり', tone: 'yes' })
  }
  if (power === 'yes') {
    icons.push({ key: 'power', icon: '⚡', label: '電源あり', text: 'あり', tone: 'yes' })
  }
  return icons
}

// (design-fix-power-chip) compact（施設情報を閉じていても見える右下チップ）の
// 並び順: 左から 電源 ⚡ → Wi-Fi 📶 → 車椅子 ♿。右端は車椅子、車椅子がなければ
// Wi-Fi が右端。Wi-Fi は意味文字なし（📶 のみ）のピル、その他は意味文字付き。
// 電源・Wi-Fi は cornerAmenityIcons が「あり」のみ含めるため、
// なし・未登録ではここにも入らない。
export function cornerAmenityChipIcons(icons) {
  const list = icons ?? []
  return [
    ...list.filter(it => it.key === 'power'),
    ...list.filter(it => it.key === 'wifi').map(it => ({ ...it, text: '' })),
    ...list.filter(it => it.key === 'wheelchair'),
  ]
}

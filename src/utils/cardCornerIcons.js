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
 *       あり（'yes'）→ 緑系（文字「有」）／なし（'no'）→ グレー系（文字「無」）。
 *       未登録（unknown）は出さない
 *       （design-fix-chip-labels: 有りが「有」、無りが「無」のアイコン＋文字。
 *       情報が無い（未記録）ときは表示しない）
 *       （design-fix-wifi-icon: アイコンは 📶（携帯電話の電波強度に見える）
 *       でなく Wi-Fi の定番マーク＝下に点＋上に広がる弧3本の SVG。
 *       絵文字ではないためこの関数の icon は null のままにし、
 *       描画は表示側（FacilityCornerIcons の WifiGlyph）が担う）
 *   - 電源: powerStatus（powerWifi.js・power_supply / socket 系キー）
 *       あり（'yes'）→ ⚡ 緑系（文字「あり」）。なし・未登録は出さない
 *
 * アイコンは車椅子・電源が既存の表示で使っている絵文字（♿ ⚡）、
 * Wi-Fi は表示側が描く SVG マーク（icon は null）。
 * 色だけに頼らないため、各チップに意味を表す文字（text）を添える
 * （表示側は アイコン＋text のピルで描画する）。
 * 施設カードでは、登録済みの非対応も中立色で表示できる。
 */
import { wheelchairState } from './accessibility'
import { powerWifiStatus } from './powerWifi'
import { parseWikipediaTag, wikipediaArticleUrl } from './wikipedia'
import { facilityLinks } from './facilityLabels'

/**
 * @param {object|null|undefined} tags OSM タグ
 * @param {{showWheelchairNo?: boolean}} [options] 車椅子の非対応も表示する
 * @returns {Array<{key: string, icon: string, label: string, text: string, tone: 'yes'|'limited'|'no'}>}
 *          表示するアイコンの配列（並び順: 車椅子 → Wi-Fi → 電源）。
 *          text は色だけに頼らないための意味文字（表示側の文字バッジ）。
 *          該当なしは空配列。
 */
export function cornerAmenityIcons(tags, { showWheelchairNo = false } = {}) {
  const icons = []
  const wc = wheelchairState(tags)
  if (wc === 'yes') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子対応', text: '対応', tone: 'yes' })
  } else if (wc === 'limited') {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子一部対応（条件付き）', text: '一部', tone: 'limited' })
  } else if (wc === 'no' && showWheelchairNo) {
    icons.push({ key: 'wheelchair', icon: '♿', label: '車椅子非対応', text: '非対応', tone: 'no' })
  }
  const { wifi, power } = powerWifiStatus(tags || {})
  // (design-fix-chip-labels) Wi-Fi は有りが「有」・無りが「無」。
  // icon は null（表示側の SVG マーク）
  if (wifi === 'yes') {
    icons.push({ key: 'wifi', icon: null, label: 'Wi-Fi対応', text: '有', tone: 'yes' })
  } else if (wifi === 'no') {
    icons.push({ key: 'wifi', icon: null, label: 'Wi-Fiなし', text: '無', tone: 'no' })
  }
  if (power === 'yes') {
    icons.push({ key: 'power', icon: '⚡', label: '電源あり', text: 'あり', tone: 'yes' })
  }
  return icons
}

// (design-fix-power-chip) compact（施設情報を閉じていても見える右下チップ）の
// 並び順: 左から 電源 ⚡ → Wi-Fi（SVGマーク）→ 車椅子 ♿。右端は車椅子、
// 車椅子がなければ Wi-Fi が右端。
// (design-fix-chip-labels) Wi-Fi チップも意味文字（有／無）を付ける
// （旧: マークのみ）。電源は cornerAmenityIcons が「あり」のみ含めるため、
// なし・未登録ではここにも入らない。Wi-Fi は「無」（internet_access=no）
// のときもここに含まれる。
export function cornerAmenityChipIcons(icons) {
  const list = icons ?? []
  return [
    ...list.filter(it => it.key === 'power'),
    ...list.filter(it => it.key === 'wifi'),
    ...list.filter(it => it.key === 'wheelchair'),
  ]
}

/**
 * (design-fix-wiki-chip-row) Wikipedia の「Wiki」文字チップ（車椅子チップの
 * 隣・右下チップ列の末尾に置く用）。旧: 写真右下に縦積みする W アイコン
 * ボタン（FacilityWikiIcons）だったのが、チップ列への横並び統合に移行した。
 *
 * tags.wikipedia があるときだけ { key: 'wiki', text: 'Wiki', label,
 * href } を返し、无しのときは null（表示側は null のとき描画しない）。
 * href は wikipediaArticleUrl（言語コード:記事名 形式を解釈）。
 *
 * @param {object|null|undefined} tags OSM タグ
 * @returns {{key: string, text: string, label: string, href: string}|null}
 */
export function cornerWikiChip(tags) {
  const ref = parseWikipediaTag(tags?.wikipedia)
  if (!ref) return null
  return {
    key: 'wiki',
    text: 'Wiki',
    label: 'Wikipediaで読む',
    href: wikipediaArticleUrl(ref),
  }
}

/**
 * (official-site-chip) 公式サイトの「公式」チップ（右下チップ列の末尾に置く用）。
 * facilityLinks の「公式サイト」項目（SNSドメインでない website /
 * official_website / contact:website）があるときだけ
 * { key: 'site', text: '公式', label, href } を返し、ないときは null。
 * チップのタップで公式サイトを開く（カード本文の「公式サイト」リンク行は
 * 削除済みで、ここが公式サイトへの唯一の導線になる）。
 *
 * @param {object|null|undefined} tags OSM タグ
 * @returns {{key: string, text: string, label: string, href: string}|null}
 */
export function cornerSiteChip(tags) {
  const link = (facilityLinks(tags) || []).find((it) => it.label === '公式サイト')
  if (!link) return null
  return {
    key: 'site',
    text: '公式',
    label: '公式サイトを開く',
    href: link.url,
  }
}

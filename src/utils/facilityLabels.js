/**
 * (#44 生活者目線UI) OSMタグ → 日本語の施設タイプラベル
 *
 * 「生活者目線UI」方針: 施設カード・一覧表では「OSM生データ（node/way、
 * amenity=cafe など）」を主表示にせず、生活者の言葉で施設の種類を表示する。
 * OSM ID やタグ全文は補助情報として扱い（MobileFacilityDetail 等で）非表示の
 * 詳細部に退ける。
 *
 * 解決順序:
 *   1. iDプリセット由来の辞書（src/data/presetLabels.js、
 *      @openstreetmap/id-tagging-schema から npm run gen:preset-labels で生成）で
 *      日本語化（プリセットの日本語名をそのまま使う）。
 *   2. プリセットで引けない値 → 施設カテゴリ（CATEGORIES）との照合でラベル取得
 *   3. それでもダメなら生の値をそのまま返す（稀）
 */
import { CATEGORIES } from '../data/categories'
import { PRESET_LABELS } from '../data/presetLabels'
import { categoryMatchesElement } from './categoryMatch'

/**
 * 名前の無い施設を表示する際の代替文言。
 * 「名前のない要素」は実在の名前に見えてしまうため、括弧付きの「（名称不明）」に統一する。
 */
export const NAME_FALLBACK = '（名称不明）'

/**
 * 名前のない代わりにデータ側で格納される既知の文言。
 * 表示では NAME_FALLBACK に置き換える（データ出力には影響させない）。
 * まちメモ帳のアイテムは名前の無い施設に name:'名称なし' を持つ。
 */
const NAME_SENTINELS = new Set(['名称なし'])

/**
 * 施設に実名（name または name:ja）があるかを返す。
 * データ側のセンチネル（名称なし）は「名前がない」として扱う。
 * 種別名で表示される施設は実名を持たないので「名前なし」として扱う
 * （表示名の変化に追随させない）。
 */
export function hasFacilityName(result) {
  return facilityNames(result).length > 0
}

function facilityNames(result) {
  return [result?.tags?.['name:ja'], result?.name, result?.tags?.name]
    .filter((name) => typeof name === 'string')
    .map((name) => name.trim())
    .filter((name) => name && !NAME_SENTINELS.has(name))
}

export function facilityAliases(result) {
  const [primary, ...otherNames] = facilityNames(result)
  const tags = result?.tags
  const aliases = [tags?.alt_name, tags?.['alt_name:ja']]
    .filter((value) => typeof value === 'string')
    .flatMap((value) => value.split(';').map((name) => name.trim()))
  return [...new Set([...otherNames, ...aliases])].filter((name) => name && name !== primary)
}

/**
 * 施設名を取得（name:ja → name → 種別名 → フォールバック）
 * 名前の無い施設は、タグから導ける種別名（トイレ・レストラン等の
 * 日本語ラベル）を返す。種別名が導けない場合（facilityTypeLabel が生値や
 * 「施設」に落ちるケース）はフォールバック（既定 NAME_FALLBACK＝（名称不明））。
 * データ側のセンチネル（名称なし）は「名前がない」として扱う。
 * データ側の name 値は変更しない（表示だけの解決）。
 */
export function facilityName(result, fallback = NAME_FALLBACK) {
  return facilityNames(result)[0] || derivedTypeLabel(result) || fallback
}

/**
 * 住所表示（city → suburb → street → housenumber の順）
 * @param {object|null} tags
 * @returns {string} 住所文字列（該当タグがなければ ''）
 */
export function formatAddress(tags) {
  if (!tags) return ''
  const parts = [
    tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
    tags['addr:suburb'] || tags['addr:neighbourhood'],
    tags['addr:street'],
    tags['addr:housenumber']
  ].filter(Boolean)
  return parts.join(' ')
}

/**
 * 建物の階数表示（building:levels / building:levels:underground から整形）
 * @param {object|null} tags
 * @returns {string} 例: '5階' / '地上5階・地下1階' / '地下1階'（該当タグがなければ ''）
 */
export function formatBuildingLevels(tags) {
  if (!tags) return ''
  const parse = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const levels = parse(tags['building:levels'])
  const underground = parse(tags['building:levels:underground'])
  if (levels !== null && underground !== null) return `地上${levels}階・地下${underground}階`
  if (levels !== null) return `${levels}階`
  if (underground !== null) return `地下${underground}階`
  return ''
}

/**
 * 料金表示（fee / charge から整形）
 * fee=no は「無料」。charge があればその表記（料金表記そのもの）を優先し、
 * 無ければ fee=yes を「有料」とする。
 * @param {object|null} tags
 * @returns {string} 料金表示（該当タグがなければ ''）
 */
export function formatFee(tags) {
  if (!tags) return ''
  if (tags.fee === 'no') return '無料'
  if (tags.charge) return tags.charge
  if (tags.fee === 'yes') return '有料'
  return ''
}

/**
 * 駐車・駐輪台数表示（capacity / capacity:disabled から整形）
 * 対象は駐車場（amenity=parking）と駐輪場（amenity=bicycle_parking）のみ。
 * 他の施設の capacity は人数などを指すため対象外。
 * @param {object|null} tags
 * @returns {{ label: string, text: string }|null} 例: { label: '駐車台数', text: '50台（車椅子用2台）' }
 */
export function formatCapacity(tags) {
  if (!tags) return null
  const isCar = tags.amenity === 'parking'
  const isBike = tags.amenity === 'bicycle_parking'
  if (!isCar && !isBike) return null
  const parse = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const total = parse(tags.capacity)
  if (total === null) return null
  const disabled = parse(tags['capacity:disabled'])
  return {
    label: isCar ? '駐車台数' : '駐輪台数',
    text: disabled !== null ? `${total}台（車椅子用${disabled}台）` : `${total}台`
  }
}

/**
 * 施設の所在階表示（level から整形）
 * OSM の level は 0 が地上階、負数が地下。日本式の階表記に直す:
 * 0 は省略し、2 → 3階 / -1 → 地下1階と表示する。範囲・複数の値はそのまま返す。
 * @param {object|null} tags
 * @returns {string} 所在階表示（該当タグがなければ ''）
 */
export function formatLevel(tags) {
  if (!tags) return ''
  const raw = tags.level
  if (raw == null || raw === '') return ''
  const n = Number(raw)
  if (n === 0) return ''
  if (Number.isInteger(n)) {
    if (n > 0) return `${n + 1}階`
    return `地下${-n}階`
  }
  return String(raw)
}

const SMOKING_LABELS = {
  yes: '喫煙可',
  no: '禁煙',
  separated: '分煙',
  isolated: '分煙（喫煙室あり）',
  outside: '屋外のみ喫煙可',
  dedicated: '喫煙専用室あり'
}

/**
 * 喫煙可否表示（smoking から整形）
 * @param {object|null} tags
 * @returns {string} 喫煙表示（該当タグがなければ ''）
 */
export function formatSmoking(tags) {
  if (!tags) return ''
  return SMOKING_LABELS[tags.smoking] || ''
}

/**
 * ブランド表示（brand。施設名と同じなら出さない）
 * @param {object|null} result
 * @returns {string} ブランド名（なければ ''）
 */
export function formatBrand(result) {
  const tags = (result && result.tags) || {}
  const brand = tags.brand || ''
  if (!brand) return ''
  if (brand === tags.name || brand === (result && result.name)) return ''
  return brand
}

/**
 * 公式サイトURLを取得（scheme付きのhttp(s) URLのみ有効とみなす）
 */
export function safeWebsite(tags) {
  if (!tags) return ''
  const url = tags.website || tags.official_website || ''
  return /^https?:\/\//.test(url) ? url : ''
}

/** SNSタグのURLまたはアカウント名をリンクにする。 */
export function buildSnsLink({ label, domain }, value) {
  if (typeof value !== 'string') return null
  const directUrl = value.trim()
  if (/^https?:\/\//i.test(directUrl)) {
    return { label, url: directUrl, display: directUrl }
  }
  const account = directUrl.replace(/^@/, '')
  if (!account) return null
  return { label, url: `https://${domain}/${account}`, display: account }
}

const CONTACT_SOURCES = [
  { label: 'Instagram', domain: 'instagram.com', domains: ['instagram.com'], keys: ['contact:instagram', 'instagram'] },
  { label: 'X.com', domain: 'x.com', domains: ['x.com', 'twitter.com'], keys: ['contact:x', 'contact:twitter', 'x', 'twitter'] },
]

function matchesDomain(url, domains) {
  if (!url) return false
  try {
    const { hostname } = new URL(url)
    return domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

function socialLink(tags, source, websites) {
  for (const key of source.keys) {
    const value = tags?.[key]
    if (typeof value !== 'string') continue
    const accountOrUrl = value.trim()
    if (!/^https?:\/\//i.test(accountOrUrl) && !/^@?[\w.]+$/.test(accountOrUrl)) continue
    const link = buildSnsLink(source, accountOrUrl)
    if (link && matchesDomain(link.url, source.domains)) return link
  }
  const url = websites.find(value => matchesDomain(value, source.domains))
  return url ? { label: source.label, url } : null
}

/** サイト欄にSNSのURLが入っている場合も、各サービスを一度だけ表示する。 */
export function facilityLinks(tags) {
  const websites = [tags?.website, tags?.official_website, tags?.['contact:website']]
    .map(website => safeWebsite({ website }))
    .filter(Boolean)
  const links = CONTACT_SOURCES.map(source => socialLink(tags, source, websites)).filter(Boolean)
  const site = websites.find(url => !CONTACT_SOURCES.some(source => matchesDomain(url, source.domains)))
  if (site) links.push({ label: '公式サイト', url: site })
  return links
}

// ===== 日本語ラベル辞書（iDプリセット由来・src/data/presetLabels.js） =====

// 同点の候補を決定的に1つへ絞り込むための主要キー優先順
// （旧手書き辞書の TAG_SOURCES の解決順と同じ）。
const TAG_KEY_PRIORITY = [
  'amenity', 'shop', 'tourism', 'leisure', 'healthcare', 'office',
  'craft', 'sport', 'railway', 'aeroway', 'emergency', 'highway'
]

/** 施設のタグが指定タグのすべてを含むか（iD の照合と同じ考え方） */
function tagsContainAll(tags, required) {
  for (const key of Object.keys(required)) {
    if (tags[key] !== required[key]) return false
  }
  return true
}

/** プリセットタグのうち最も優先の高い主要キーの順位（無ければ Infinity） */
function primaryTagRank(presetTags) {
  let rank = Infinity
  for (const key of Object.keys(presetTags)) {
    const r = TAG_KEY_PRIORITY.indexOf(key.split(':')[0])
    if (r !== -1 && r < rank) rank = r
  }
  return rank
}

/**
 * iDプリセットのタグ → 日本語ラベルを引く（#2026-12 実装）。
 * プリセットのタグがすべて施設のタグに含まれる候補の中から、
 * 最もタグ数の多い（具体的な）ものを選ぶ。同点は主要キーの優先順
 * （amenity > shop > tourism > …）、それでも同点ならタグのシグネチャ順で
 * 決定的に1つへ定める（複数タグのプリセットも対象）。
 * @param {object} tags - 施設のタグ
 * @returns {string|null} 日本語ラベル（該当なしなら null）
 */
function resolvePresetLabel(tags) {
  if (!tags) return null
  let best = null
  let bestCount = 0
  let bestRank = Infinity
  let bestSig = ''
  for (const entry of PRESET_LABELS) {
    if (!tagsContainAll(tags, entry.tags)) continue
    const count = Object.keys(entry.tags).length
    const rank = primaryTagRank(entry.tags)
    const sig = JSON.stringify(entry.tags)
    if (
      count > bestCount ||
      (count === bestCount &&
        (rank < bestRank || (rank === bestRank && sig < bestSig)))
    ) {
      best = entry
      bestCount = count
      bestRank = rank
      bestSig = sig
    }
  }
  return best ? best.label : null
}

/**
 * 施設カテゴリの照合順（単一タイプ優先 → 合集合は後回し）
 * 辞書に載らない値に対して、どのカテゴリラベルで表示するか決める。
 */
const CATEGORY_MATCH_ORDER = [
  'cafe', 'restaurant', 'fast_food', 'bar_izakaya', 'convenience',
  'retail', 'pharmacy', 'hospital', 'school', 'bank', 'toilets', 'telephone',
  'public_facility', 'park', 'sports', 'museum', 'worship', 'religious_grounds', 'sightseeing', 'historic_site', 'visitor_leisure',
  'accommodation', 'transport', 'food_drink',
  // (parking-split) 駐車場2種別: amenity=parking は transport ではなく
  // parking_general / parking_monthly で照合する（ユーザー決定 2026-12-17）
  'parking_general', 'parking_monthly',
  'funeral', 'bath', 'hair_beauty', 'cleaning', 'car_repair', 'tattoo', 'storage_rental',
  'venue', 'entertainment', 'evacuation', 'aed', 'water_supply', 'emergency_phone',
  'fire_hydrant', 'fire_extinguisher', 'disaster_response', 'craft',
  // 入口・門（entrance-gate-category）: 単一タイプの種別を先に照合し、
  // 最後に当てる（barrier=gate 等は既存カテゴリに掛からなかったものだけ）
  'entrance_gate'
]

/**
 * (A3) 要素が該当するカテゴリIDを返す（該当なければ null）
 * カテゴリ別情報設計（categoryProfiles.js）のプロファイル解決に使う。
 * @param {object} result - Overpass result（{ type, id, tags }）
 * @returns {string|null} 例: 'cafe' / 'park' / 'transport'
 */
export function facilityCategoryId(result) {
  const tags = (result && result.tags) || {}
  if (!Object.keys(tags).length) return null
  for (const catId of CATEGORY_MATCH_ORDER) {
    if (categoryMatchesElement(catId, result)) return catId
  }
  return null
}

// 礼拝施設のプリセットがない場合は、建物タグで分かる種別を使う。
const WORSHIP_BUILDING_LABELS = new Map([
  ['shrine', '神社'],
  ['temple', '寺院'],
  ['church', '教会'],
])

/**
 * 要素の施設タイプを日本語ラベルで返す（導出できた場合のみ）。
 * 辞書・カテゴリ照合のどちらにも一致しなければ null を返す。
 * facilityName（名前の無い施設の表示名）が種別名を使う判定に使う。
 * @param {object} result - Overpass result（{ type, id, tags }）
 * @returns {string|null} 例: 'カフェ' / '公園' / '駅'（導出不能なら null）
 */
function derivedTypeLabel(result) {
  const tags = (result && result.tags) || {}

  // 0. (parking-split) 駐車場: access/fee/name で「一般」と「月極・専用」の
  // 2種別に分ける（ユーザー決定 2026-12-17）。iDプリセット辞書の
  // 「駐車場」（amenity=parking）など粒の粗いラベルより新しい2名を優先する。
  if (tags.amenity === 'parking') {
    if (categoryMatchesElement('parking_general', result)) return '駐車場（一般）'
    if (categoryMatchesElement('parking_monthly', result)) return '駐車場（月極・専用）'
  }

  // 1. iDプリセット由来の辞書で日本語化（最も具体的なプリセット）
  const presetLabel = resolvePresetLabel(tags)
  if (presetLabel) {
    if (tags.amenity === 'place_of_worship' && !tags.religion) {
      return WORSHIP_BUILDING_LABELS.get(tags.building) ?? presetLabel
    }
    return presetLabel
  }

  // 2. カテゴリ照合（例: leisure=marina → 「公園」に該当しなければ次へ…）
  for (const catId of CATEGORY_MATCH_ORDER) {
    if (categoryMatchesElement(catId, result)) {
      const cat = CATEGORIES.find((c) => c.id === catId)
      if (catId === 'worship') return WORSHIP_BUILDING_LABELS.get(tags.building) ?? '宗教施設全般'
      if (cat) return cat.label
    }
  }

  return null
}

/**
 * 要素の施設タイプを日本語ラベルで返す（#44）
 * @param {object} result - Overpass result（{ type, id, tags }）
 * @returns {string} 例: 'カフェ' / '公園' / '駅'
 */
export function facilityTypeLabel(result) {
  const derived = derivedTypeLabel(result)
  if (derived) return derived

  // 3. フォールバック: 生値（稀）。英語の生タグ値は表示名（facilityName）では使わない
  const tags = (result && result.tags) || {}
  const raw = tags.amenity || tags.shop || tags.tourism || tags.leisure ||
    tags.healthcare || tags.office || tags.craft || tags.sport ||
    tags.railway || tags.aeroway
  return raw || '施設'
}

// PRESET_LABELS 辞書から導出できる日本語ラベルの全集。
// 「検索語の末尾が施設種別名か」判定（Overpass 名前検索フォールバックの
// 並び順、geo.js）に使う。
const DICTIONARY_TYPE_LABELS = [...new Set(PRESET_LABELS.map((e) => e.label))]

/**
 * 検索語の末尾が施設種別名（PRESET_LABELS 辞書から導出できる日本語ラベル）
 * の場合、その種別名を返す。複数一致する場合は最も長い（最も具体的な）
 * 方を返す。
 * 例: 「岡山大学」→「大学」（amenity=university 候補を優先）、「みらい公園」
 * →「公園」、「新岡山駅」→「駅」。
 * Overpass 名前検索フォールバック（geo.js の prepareNameSearchCandidates）
 * の「種別一致」ランキングに使う。
 * 注: カテゴリラベル（「小学校」等）は含めない。一般的なタグ付け
 * （amenity=school →「学校」）と一致しなくなるため。
 * @param {string} query 検索語
 * @returns {string|null} 末尾の種別名（種別名で終わらなければ null）
 */
export function trailingTypeLabel(query) {
  const q = String(query || '').trim()
  if (!q) return null
  let best = null
  for (const label of DICTIONARY_TYPE_LABELS) {
    if (label.length > q.length) continue
    if (!q.endsWith(label)) continue
    if (!best || label.length > best.length) best = label
  }
  return best
}

import aliases from '../data/searchAliases.json'
/**
 * 地理関連ユーティリティ（Nominatimジオコード、BBOX計算）
 */

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search'
const USER_AGENT = 'Machi-Scrapbook/0.1 (https://armd-02.github.io/machi-scrapbook/)'

// (#63) 検索エリア判定（searchAreaFromGeocode）でBBOXの妥当性を確認するのに使う
import { isValidBbox } from './searchBbox'
// 距離計算（viewbox 付きジオコード候補の距離順再ソートに使う）
import { haversineKm } from './nearbyCandidates'
import { executeOverpassQuery } from './overpass'
// 施設種別ラベルと「検索語の末尾が種別名か」判定
// （Overpass 名前検索フォールバックのランキングに使う）
import { facilityTypeLabel, trailingTypeLabel } from './facilityLabels'

/**
 * Nominatimの boundingbox（文字列配列 [south,north,west,east]）を
 * { south, north, west, east } オブジェクトに変換する。無い場合は null。
 */
function toBbox(rawBbox) {
  if (!Array.isArray(rawBbox) || rawBbox.length !== 4) return null
  return {
    south: parseFloat(rawBbox[0]),
    north: parseFloat(rawBbox[1]),
    west: parseFloat(rawBbox[2]),
    east: parseFloat(rawBbox[3])
  }
}

// addressdetails で「市区町村」レベルに対応するキー（最初に非空のものを採用）
const CITY_KEYS = ['city', 'town', 'village', 'municipality', 'borough']

/**
 * addressdetails から都道府県（state）と市区町村（city/town/village等）を抽出
 * @param {object|null} addressdetails Nominatimの addressdetails
 * @returns {{ prefecture: string, city: string }}
 */
function extractAddress(addressdetails) {
  const ad = addressdetails || {}
  const prefecture = (ad.state || ad.province || '').trim()
  let city = ''
  for (const key of CITY_KEYS) {
    if (ad[key] && String(ad[key]).trim()) {
      city = String(ad[key]).trim()
      break
    }
  }
  return { prefecture, city }
}

/**
 * 指定点を中心に ±padDeg 度の viewbox（BBOX）を作る。
 * 「地名検索」（明示的なジオコード）で現在位置が取得できていれば、viewbox
 * パラメータを付けて現在地に近い結果を優先する（仕様 §6）。bounded=1 は
 * 付けない（viewbox は結果の優先付けのみで、範囲外の結果も返り得る）。
 * @param {{ lat: number, lon: number }|null} center 現在位置（無い場合は null）
 * @param {number} [padDeg=0.15] 中心からのオフセット（度）。仕様: ±0.15度程度
 * @returns {{south, west, north, east}|null}
 */
export function viewboxAround(center, padDeg = 0.15) {
  if (!center) return null
  const { lat, lon } = center
  if (![lat, lon].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  return {
    south: lat - padDeg,
    west: lon - padDeg,
    north: lat + padDeg,
    east: lon + padDeg
  }
}

/**
 * viewbox（BBOX）を Nominatim の viewbox パラメータ文字列にする。
 * 形式: min_lon,max_lat,max_lon,min_lat
 * @returns {string|null} 無効なBBOXなら null
 */
function viewboxParam(bbox) {
  if (!bbox) return null
  const { south, west, north, east } = bbox
  if (![south, west, north, east].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return null
  }
  // 小数点以下6桁に丸めて末尾の0を除く（浮点誤差の混入を防ぐ）
  const r = (n) => n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
  return [west, north, east, south].map(r).join(',')
}

/**
 * 地名をジオコードする（Nominatim）
 * @param {string} query - 地名（例: "大阪市北区"）
 * @param {{ viewbox?: object|null }} [options] - viewbox（BBOX）。現在位置
 *   付近を優先するために付ける（viewboxAround で生成）
 * @returns {Promise<object|null>} - { lat, lon, display_name, type, boundingbox }
 */
let lastRequestTime = 0

export async function geocode(query, { viewbox = null } = {}) {
  if (!query || query.trim() === '') return null

  // Nominatim利用規約: 最大1リクエスト/秒
  const elapsed = Date.now() - lastRequestTime
  const waitMs = Math.min(1000, Math.max(0, 1000 - elapsed))
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }

  const params = new URLSearchParams({
    q: query.trim(),
    format: 'json',
    limit: '1',
    countrycodes: 'jp'
  })
  const vb = viewboxParam(viewbox)
  if (vb) params.set('viewbox', vb)

  const url = `${NOMINATIM_URL}?${params.toString()}`

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT
      }
    })

    if (!response.ok) {
      throw new Error(`Nominatim APIエラー (${response.status})`)
    }

    const data = await response.json()
    lastRequestTime = Date.now()

    if (data.length === 0) return null

    const result = data[0]
    return {
      lat: parseFloat(result.lat),
      lon: parseFloat(result.lon),
      displayName: result.display_name,
      type: result.type,
      boundingbox: toBbox(result.boundingbox)
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('ジオコードに失敗しました')
    }
    throw error
  }
}

/**
 * Nominatim の class:type から候補の種別（日本語）を返す。
 * 同名・同住所でも実体が違う候補（駅舎・バス停・レンタサイクル等）を
 * ラベル上で区別するために使う。地名そのもの（place/boundary）は種別なし。
 */
const NOMINATIM_KIND_LABELS = {
  'railway:station': '駅', 'railway:halt': '駅', 'railway:stop': '停車位置',
  'railway:tram_stop': '電停', 'railway:subway_entry': '地下鉄出入口',
  'railway:subway_entrance': '地下鉄出入口', 'railway:train_station_entrance': '駅出入口',
  'railway:platform': 'ホーム', 'public_transport:stop_position': '停車位置',
  'building:train_station': '駅',
  'highway:bus_stop': 'バス停', 'highway:platform': 'バス停',
  'amenity:bus_station': 'バスターミナル', 'amenity:bicycle_rental': 'レンタサイクル',
  'amenity:parking': '駐車場', 'amenity:fuel': 'ガソリンスタンド',
  'amenity:taxi': 'タクシー乗り場',
  'public_transport:station': '駅', 'public_transport:platform': 'ホーム',
  'aeroway:aerodrome': '空港', 'aeroway:terminal': '空港ターミナル'
}

function nominatimKind(row) {
  const category = row?.class ?? row?.category
  if (!category || !row.type) return ''
  return NOMINATIM_KIND_LABELS[category + ':' + row.type] || (category === 'highway' ? '道路' : '')
}

// 地名ジオコード候補の提示上限件数。Nominatim の取得件数（limit）、
// 距離順ソート後の切り詰め件数、Overpass 名前検索フォールバックの
// 提示件数のすべてがこの値を共有する
export const GEOCODE_CANDIDATE_LIMIT = 40

/**
 * 地名のジオコード候補を複数取得する（Nominatim、limit=40）
 *
 * トップの地名入力サジェストや、複数候補の提示（候補が2件以上で利用者に
 * 選ばせる流れ）に使う。geocode() と同じくレート制限（最大1リクエスト/秒）を
 * 守る（モジュール内の lastRequestTime を共有）。
 *
 * @param {string} query - 地名（例: "上本町"）
 * @param {{ viewbox?: object|null, limit?: number }} [options]
 *   viewbox: 現在位置付近を優先するBBOX（viewboxAround で生成）。
 *   Nominatim の viewbox パラメータ（min_lon,max_lat,max_lon,min_lat）として
 *   付く。bounded=1 は付けない。
 *   limit: 取得件数（既定 GEOCODE_CANDIDATE_LIMIT=40）
 * @returns {Promise<Array>} - 候補の配列。各候補: { lat, lon, displayName,
 *   name, prefecture, city, type, boundingbox }
 *   （prefecture/city は addressdetails の state / city・town・village 等から抽出）
 */
export async function geocodeCandidates(query, { viewbox = null, limit = GEOCODE_CANDIDATE_LIMIT } = {}) {
  if (!query || query.trim() === '') return []

  // Nominatim利用規約: 最大1リクエスト/秒（geocode() と共有）
  const elapsed = Date.now() - lastRequestTime
  const waitMs = Math.min(1000, Math.max(0, 1000 - elapsed))
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }

  const params = new URLSearchParams({
    q: query.trim(),
    format: 'json',
    limit: String(limit),
    addressdetails: '1',
    countrycodes: 'jp'
  })
  const vb = viewboxParam(viewbox)
  if (vb) params.set('viewbox', vb)

  const url = `${NOMINATIM_URL}?${params.toString()}`

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT
      }
    })

    if (!response.ok) {
      throw new Error(`Nominatim APIエラー (${response.status})`)
    }

    const data = await response.json()
    lastRequestTime = Date.now()

    const candidates = (data || []).map((row) => {
      const { prefecture, city } = extractAddress(row.address || row.addressdetails)
      return {
        lat: parseFloat(row.lat),
        lon: parseFloat(row.lon),
        displayName: row.display_name,
        name: (row.name || '').trim(),
        prefecture,
        city,
        type: row.type,
        addresstype: row.addresstype || '',
        kind: nominatimKind(row),
        boundingbox: toBbox(row.boundingbox)
      }
    })
    // 実質同じ候補（同じラベルで中心が約100m以内）の重複を除く
    const kept = []
    for (const c of candidates) {
      const label = geocodeCandidateLabel(c)
      const dup = kept.some((k) =>
        geocodeCandidateLabel(k) === label &&
        Math.abs(k.lat - c.lat) < 0.001 &&
        Math.abs(k.lon - c.lon) < 0.001)
      if (!dup) kept.push(c)
    }
    return kept
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('ジオコードに失敗しました')
    }
    throw error
  }
}

/**
 * ジオコード候補を指定点からの距離（km）の近い順に並び替え、先頭 N 件を返す。
 * Nominatim は結果を距離順に並べないため、viewbox を付けて現在地付近を優先
 * しても最寄りの候補が下位に沈み得る（取得件数が少ないと最寄りが候補に入らない）。
 * そのため viewbox 付きの「地名検索」では GEOCODE_CANDIDATE_LIMIT 件取得してから
 * 本関数で距離順に並べ替えて先頭 GEOCODE_CANDIDATE_LIMIT 件を使う。
 * @param {Array} candidates geocodeCandidates() の戻り値
 * @param {{ lat: number, lon: number }} center 現在位置
 * @param {number} [maxCount=GEOCODE_CANDIDATE_LIMIT] 保持する候補数
 * @returns {Array} 距離順に並び替えた候補（先頭 maxCount 件）
 */
export function sortCandidatesByDistance(candidates, center, maxCount = GEOCODE_CANDIDATE_LIMIT) {
  const list = Array.isArray(candidates) ? candidates : []
  if (!center || !list.length) return list
  const { lat, lon } = center
  const dist = (c) => haversineKm(lat, lon, c.lat, c.lon)
  return [...list].sort((a, b) => dist(a) - dist(b)).slice(0, maxCount)
}

/**
 * displayName の先頭部分（最初のコンマより前）を返す
 */
function displayNameLeadingPart(displayName) {
  if (!displayName) return ''
  const text = String(displayName)
  const idx = text.indexOf(',')
  return (idx >= 0 ? text.slice(0, idx) : text).trim()
}

/**
 * 距離（km）を表示用に整形する。「約320m」「約1.2km」「約12km」
 */
function formatDistance(km) {
  if (km < 1) return `約${Math.max(1, Math.round(km * 1000))}m`
  if (km < 10) return `約${km.toFixed(1)}km`
  return `約${Math.round(km)}km`
}

/**
 * ジオコード候補の表示ラベルを作る: 「名称（種別・都道府県市区町村）」形式。
 * 例: 「上本町（鹿児島県鹿児島市）」「小倉（福岡県北九州市）」
 * - 市区町村が取れない場合は都道府県だけ: 「○○（鹿児島県）」
 * - 都道府県・市区町村のどちらも無い場合は displayName の先頭部分だけ
 * - 名称は name を採用。name が無い場合は displayName の先頭部分を使う
 * - 距離を持つ候補（周辺候補・Overpass 由来）は距離も表示: 「○○（駅・約320m）」
 * - 駅候補に事業者名があれば種別の「駅」の代わりに事業者名を表示:
 *   「大阪梅田（阪急電鉄）」「大阪梅田（阪神電気鉄道・約450m）」。
 *   事業者名は operator フィールド（stations.json 由来）または
 *   tags.operator（全国名前検索 Overpass 由来）のどちらかを取る
 * @param {{ includeDistance?: boolean }} [options] includeDistance: false で
 *   距離部分を省いたラベルを返す（サジェスト行で距離を右寄せ分離表示する際に使用）
 */
export function geocodeCandidateLabel(candidate, options = {}) {
  if (!candidate) return ''
  const name = (candidate.name && candidate.name.trim())
    ? candidate.name.trim()
    : displayNameLeadingPart(candidate.displayName)
  const prefecture = (candidate.prefecture || '').trim()
  const city = (candidate.city || '').trim()
  // 種別表示（駅は事業者名に置き換わる）は geocodeCandidateKindLabel に任せる
  const kindLabel = geocodeCandidateKindLabel(candidate)
  const area = prefecture && city ? prefecture + city : (prefecture || city)
  const parts = [kindLabel, area].filter(Boolean)
  // 周辺候補（駅・地区・公園）は距離を表示する（仕様 §3。includeDistance: false では省く）
  const distanceText = options.includeDistance === false
    ? null
    : geocodeCandidateDistanceText(candidate)
  if (distanceText) parts.push(distanceText)

  if (!parts.length) return name
  return `${name}（${parts.join('・')}）`
}

/**
 * 候補の種別表示ラベルを返す: 駅候補に事業者名があれば「駅」の代わりに
 * 事業者名（geocodeCandidateLabel と同じ基準・operator フィールド or
 * tags.operator）。種別が無い場合は空文字列。
 * 選択後の入力欄近くの種別表示（ユーザー指摘 2026-12-19）でも使う
 */
export function geocodeCandidateKindLabel(candidate) {
  if (!candidate) return ''
  const kind = (candidate.kind || '').trim()
  const rawOperator = typeof candidate.operator === 'string'
    ? candidate.operator
    : (candidate.tags && typeof candidate.tags.operator === 'string' ? candidate.tags.operator : '')
  const operator = rawOperator.trim()
  return kind === '駅' && operator ? operator : kind
}

/**
 * 候補の距離表示テキストを返す（「約450m」「約16km」など）。
 * 距離を持つ候補（周辺候補・Overpass 由来）のみ。無い場合は null。
 * サジェスト行で名前と分けて（右寄せ）表示するために使う
 * （ユーザー指摘 2026-12-19: 名前＋種別と距離が混ざらない形にする）
 */
export function geocodeCandidateDistanceText(candidate) {
  if (!candidate) return null
  if (typeof candidate.distanceKm === 'number' && candidate.distanceKm > 0) {
    return formatDistance(candidate.distanceKm)
  }
  return null
}

/**
 * 候補の表示名に事業者名を付けて返す: 「大阪梅田（阪急電鉄）」。
 * 事業者名は stations.json 由来の operator フィールドまたは全国名前検索
 * （Overpass）由来の tags.operator のどちらかを取る（geocodeCandidateLabel と
 * 同じ出所）。事業者名が無い候補は displayName をそのまま返す。
 * displayName に既に事業者名が含まれている場合もそのまま
 * （二重付けを避ける）。サジェスト一覧では geocodeCandidateLabel が
 * 「…（阪急電鉄）」形式で表示済みだが、履歴・テキストボックス用の
 * 表示名（displayName）としては事業者名が含まれないため、ここでの
 * 付与で区別できるようにする（ユーザー指摘 2026-12-16）。
 */
export function displayNameWithOperator(candidate) {
  const dn = candidate && candidate.displayName
  if (typeof dn !== 'string' || !dn) return dn
  if (['駅', '路面電車', 'ケーブルカー'].includes(candidate.kind) && (candidate.prefecture || candidate.city)) {
    return geocodeCandidateLabel(candidate, { includeDistance: false })
  }
  const rawOperator = typeof candidate.operator === 'string'
    ? candidate.operator
    : (candidate.tags && typeof candidate.tags.operator === 'string' ? candidate.tags.operator : '')
  const operator = rawOperator.trim()
  if (!operator || dn.includes(operator)) return dn
  return `${dn}（${operator}）`
}

/**
 * BBOXの概算面積（km²）を計算
 * 日本国内の緯度帯（30°〜45°N）での概算
 */
export function calculateBboxAreaKm2(bbox) {
  const { south, north, west, east } = bbox
  const latMid = (south + north) / 2
  const latRad = (latMid * Math.PI) / 180

  const dLatKm = ((north - south) * Math.PI / 180) * 6371
  const dLonKm = ((east - west) * Math.PI / 180) * 6371 * Math.cos(latRad)

  return dLatKm * dLonKm
}

// 検索エリアの「広すぎる」ガードのしきい値（km²）。候補の元のBBOXの面積が
// この値以上なら広すぎる（検索不可）とする。国・外国の州・都道府県など、
// 広すぎる範囲はすべてこの判定でカバーする（旧都道府県名ベースのガードを
// 置き換える）。テストから参照できるように export する
export const MAX_SEARCH_AREA_KM2 = 1000

/**
 * BBOXの面積が「広すぎる」（MAX_SEARCH_AREA_KM2 km² 以上）かどうかを判定する。
 *
 * 判定対象は候補が持つ元のBBOX（searchAreaFromGeocode が約1.5km四方に拡大を
 * かける前の値）。場所入力のガードで使う: ジオコード結果が国・都道府県等の
 * 広い範囲の場合は、その全域を検索エリアに設定して巨大な Overpass クエリを
 * 発行しないようにする。
 * boundingbox が無い（点状）候補や無効なBBOXは広すぎとはみなさない。
 *
 * @param {object|null} bbox { south, north, west, east }
 * @returns {boolean} 広すぎるなら true
 */
export function isBboxTooLarge(bbox) {
  if (!isValidBbox(bbox)) return false
  return calculateBboxAreaKm2(bbox) >= MAX_SEARCH_AREA_KM2
}

// Nominatim 検索結果の addresstype うち「市区町村」（admin_level 8）レベルに
// 対応する値。日本の行政区域では市が 'city'、町が 'town'、村が 'village'
// （実 Nominatim で確認済み。例: 高山市→city、揖斐川町→town）。
// 'municipality'/'borough' は海外の対応値。都道府県は 'state'/'province'、
// 国は 'country' なのでこの例外に該当しない
const MUNICIPALITY_ADDRESSTYPES = ['city', 'town', 'village', 'municipality', 'borough']

/**
 * 候補が「市区町村」レベルの行政区域かどうかを判定する。
 *
 * 「広すぎる」ガード（isBboxTooLarge）の対象外にするのに使う。大きな市
 * （例: 高山市・約2,178 km²）は最小の県（例: 香川県・約1,876 km²）より
 * 大きく、面積だけでは市区町村と都道府県・国を区別できないため、
 * 行政区域の種類で市区町村を判定してガードの例外とする。
 *
 * 判定は候補の由来に沿う:
 * - 自治体データ（municipalities.json）由来: kind が '自治体'（municipalityToCandidate）
 * - Nominatim 由来: addresstype が市区町村レベル（city/town/village 等）
 *
 * @param {object|null} candidate geocodeCandidates や municipalityToCandidate の候補
 * @returns {boolean} 市区町村なら true
 */
export function isMunicipalityCandidate(candidate) {
  if (!candidate) return false
  if (candidate.kind === '自治体') return true
  return MUNICIPALITY_ADDRESSTYPES.includes(candidate.addresstype)
}

/**
 * BBOXが検索に大きすぎないかチェック
 * @returns {{ tooLarge: boolean, areaKm2: number, message: string|null }}
 */
export function checkBboxSize(bbox) {
  const areaKm2 = calculateBboxAreaKm2(bbox)

  // 50km x 50km = 2500 km² を目安に警告
  if (areaKm2 > 2500) {
    return {
      tooLarge: true,
      areaKm2,
      message: `検索範囲が広すぎます（約${Math.round(areaKm2).toLocaleString()} km²）。範囲を狭めると検索が早くなります。`
    }
  }

  // 200km x 200km = 40000 km² を目安にエラー扱い
  if (areaKm2 > 40000) {
    return {
      tooLarge: true,
      areaKm2,
      message: `検索範囲が大きすぎます（約${Math.round(areaKm2).toLocaleString()} km²）。必ず範囲を狭めてください。`
    }
  }

  return { tooLarge: false, areaKm2, message: null }
}

// 地球の平均半径（km）。緯度・経度1°のkm換算に使う
const EARTH_RADIUS_KM = 6371

export function searchAreaGeometry({ south, west, north, east }, around) {
  if (!around) {
    return {
      type: 'Polygon',
      coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
    }
  }

  const radians = Math.PI / 180
  const latitude = around.lat * radians
  const distance = around.radius / (EARTH_RADIUS_KM * 1000)
  const ring = Array.from({ length: 64 }, (_, index) => {
    const bearing = -index * 2 * Math.PI / 64
    const destinationLat = Math.asin(
      Math.sin(latitude) * Math.cos(distance) + Math.cos(latitude) * Math.sin(distance) * Math.cos(bearing)
    )
    const longitudeOffset = Math.atan2(
      Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude),
      Math.cos(distance) - Math.sin(latitude) * Math.sin(destinationLat)
    )
    return [around.lon + longitudeOffset / radians, destinationLat / radians]
  })
  ring.push(ring[0])
  return { type: 'Polygon', coordinates: [ring] }
}

/**
 * (#xx 2026-12-20) 検索円をデータ取得半径に合わせる: 描画する円の半径を、
 * 検索中心から結果点までの最大距離にする。表示上限で切れて実際のデータが
 * 中心付近にしか無い場合も、円はデータの実質的な範囲まで小さくなる。
 * - 結果が無い・中心無効・全結果が座標欠落: maxRadiusM を返す
 *   （従来どおり検索範囲全域の円）
 * - データが検索範囲全体に及ぶ（最大距離 >= maxRadiusM）: maxRadiusM
 *   （従来どおり）
 * - 全結果が中心と同一距離0: maxRadiusM（半径0の退化した円を避ける）
 * @param {{lat: number, lon: number}|null} center 検索の中心点
 * @param {Array<{lat?: number, lon?: number}>} results 表示中の結果点
 * @param {number} maxRadiusM 検索半径（メートル）＝円の上限
 * @returns {number} 描画円の半径（メートル）
 */
export function dataRadiusM(center, results, maxRadiusM) {
  if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)
    || !Array.isArray(results) || results.length === 0) return maxRadiusM
  let max = 0
  for (const r of results) {
    if (!r || !Number.isFinite(r.lat) || !Number.isFinite(r.lon)) continue
    const d = haversineKm(center.lat, center.lon, r.lat, r.lon) * 1000
    if (d > max) max = d
  }
  return max > 0 ? Math.min(max, maxRadiusM) : maxRadiusM
}

/**
 * (#63) 指定点を中心にした約 sideKm 正方形のBBOXを生成する。
 * ジオコード結果が駅などの小さな範囲だった場合、それを約1.5km正方形に
 * 拡大して検索エリアにするのに使う。
 * @param {{lat: number, lon: number}} center 中心点
 * @param {number} [sideKm=1.5] 一辺の長さ（km）
 * @returns {{south: number, west: number, north: number, east: number}}
 */

// ---------- 地名検索の Overpass 名前検索補完 ----------
//
// Nominatim は「検索語と完全に同名の要素」しか返さないため、名称が正確に
// 存在しない POI（例: 「岡山大学」→「岡山大学 津島キャンパス」）はどんなに
// 絞り込んでも候補にならない。そこで「Nominatim 候補のどれも name に検索語
// を含まない」場合だけ、Overpass の全国名前検索で補完する。
//
// - クエリ: nwr["name"~"<検索語>"]（範囲指定なし＝全国）。検索語は正規表現
//   として安全にエスケープする
// - エンドポイント: アプリ既定の一次エンドポイント（armd-01）のみ。フォール
//   バック連鎖（公共サーバー）には乗せない
// - タイムアウト: 周辺候補取得と同じく約25秒（[timeout:25]）
// - 候補の形状は geocodeCandidates の戻り値と互換（lat/lon・boundingbox・
//   name・displayName・kind・prefecture・city）。way/relation は bounds
//   中心を lat/lon にする（out bb）
// - 同名の候補は1件に集約（現在位置があるなら最近接・なければ先頭）。
//   件数は5件上限。現在位置がある場合は距離順にソートする

/**
 * 検索語を Overpass QL の正規表現マッチ（["name"~"..."]）用にエスケープする。
 * 1) 正規表現メタ文字をエスケープ（検索語をリテラル文字列として扱う）
 * 2) 二重引用符で囲む Overpass QL 値としてエスケープ（バックスラッシュ・
 *    二重引用符）
 * @param {string} str 検索語
 * @returns {string} エスケープ済み文字列
 */
function escapeNameRegex(str) {
  return String(str)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
}

const normalizeAlias = value => value.normalize('NFKC').toLowerCase().replace(/\s/g, '')

export function namePattern(term) {
  const key = normalizeAlias(term)
  const group = aliases.find(names => names.some(name => normalizeAlias(name) === key))
  if (!group) return escapeNameRegex(term)
  return group.map(name => escapeNameRegex(name).replace(/ +/g, ' *')).join('|')
}

/**
 * 全国名前検索（地名ジオコード補完）の Overpass QL を生成する。
 * 範囲指定なし（全国）。`out bb` で way/relation の bounds を取得する。
 * @param {string} query 検索語
 * @returns {string} Overpass QL クエリ
 */
export function buildNameSearchQuery(query) {
  const escaped = namePattern((query || '').trim())
  return `[out:json][timeout:25];nwr["name"~"${escaped}"];out bb;`
}

// タグキー → kind ラベル（候補表示用）。leisure=park のみ「公園」に
// （候補選択時の公園専用拡大ロジック kind==='公園' と整合させる）
const NAME_SEARCH_KIND_LABELS = {
  public_transport: '停留所',
  railway: '駅',
  highway: '道路',
  amenity: '施設',
  tourism: '施設',
  leisure: '施設',
  building: '建物',
  natural: '自然',
  waterway: '水路',
  place: '地域',
  landuse: '地域'
}

function nameSearchKind(tags) {
  if (tags.leisure === 'park') return '公園'
  for (const key of Object.keys(NAME_SEARCH_KIND_LABELS)) {
    if (tags[key]) return NAME_SEARCH_KIND_LABELS[key]
  }
  return ''
}

/**
 * 全国名前検索の Overpass 応答をジオコード候補に変換する
 * （geocodeCandidates の戻り値と互換の形状）。
 * - node: 自身の座標。boundingbox は null
 * - way/relation: bounds 中心を lat/lon に（out bb）。boundingbox は bounds
 * - name タグが無い要素は除外
 * @param {object} data Overpass の生 JSON
 * @returns {Array} 候補
 */
export function parseNameSearchResponse(data) {
  const elements = (data && data.elements) || []
  const out = []
  for (const el of elements) {
    const tags = el.tags || {}
    const name = (tags.name || '').trim()
    if (!name) continue

    if (el.type === 'node') {
      if (typeof el.lat !== 'number' || typeof el.lon !== 'number') continue
      out.push({
        lat: el.lat,
        lon: el.lon,
        name,
        kind: nameSearchKind(tags),
        tags,
        boundingbox: null
      })
    } else if ((el.type === 'way' || el.type === 'relation') && el.bounds) {
      const b = el.bounds
      const valid = [b.minlat, b.minlon, b.maxlat, b.maxlon].every(
        (n) => typeof n === 'number' && Number.isFinite(n)
      )
      if (!valid) continue
      out.push({
        lat: (b.minlat + b.maxlat) / 2,
        lon: (b.minlon + b.maxlon) / 2,
        name,
        kind: nameSearchKind(tags),
        tags,
        boundingbox: { south: b.minlat, west: b.minlon, north: b.maxlat, east: b.maxlon }
      })
    }
  }
  return out
}

// 同名集約で way/relation（bounds あり）を node（bounds なし）に優先させる
// しきい値（km）。同名の2候補の距離差がこれを超える場合は別の施設と見て
// 近い方を取る（bounds 優先しない）。
const BBOX_PREFERENCE_MAX_DIFF_KM = 2

/**
 * 全国名前検索の結果を提示用候補に整える。
 * - 同名の候補を1件に集約。
 *   - 双方とも bounds の有無が同じなら: 現在位置があるなら最近接・なければ先頭
 *   - 片方だけ bounds あり（way/relation）なら: 距離差が
 *     BBOX_PREFERENCE_MAX_DIFF_KM 以内なら bounds あり側を残す（検索エリアが
 *     bounds から決まるため。例: 「岡山大学 津島キャンパス」はキャンパス範囲
 *     を持つ relation を、同名の標識 node ではなく残す）。しきい値を超える
 *     距離差なら近い方（別の施設と見なす）
 * - displayName（= name）・type・addresstype・prefecture・city・distanceKm
 *   を付与
 * - 並び順:
 *   - 検索語の末尾が施設種別名（trailingTypeLabel）の場合: 種別一致候補
 *     （facilityTypeLabel がその種別名と一致する候補）を先に並べる。
 *     一致グループ内は bbox 面積の降順（キャンパス・施設敷地を優先）→
 *     距離の昇順。一致しない候補は従来どおり距離順（現在位置がある場合）。
 *     例: 「岡山大学」検索で「大学」（amenity=university）が「学校」（附属校）
 *     より先頭に来る
 *   - 末尾が種別名でない場合: 従来どおり距離順（現在位置がある場合）・
 *     なければ入力順
 * - maxCount 件で切り詰める
 * @param {Array} raw parseNameSearchResponse の戻り値
 * @param {{ lat: number, lon: number }|null} center 現在位置（未取得なら null）
 * @param {number} [maxCount=GEOCODE_CANDIDATE_LIMIT] 提示する候補の最大件数
 * @param {string} [query=''] 検索語（種別一致ランキングに使う）
 * @returns {Array} 候補（geocodeCandidates の戻り値と互換の形状）
 */
export function prepareNameSearchCandidates(raw, center, maxCount = GEOCODE_CANDIDATE_LIMIT, query = '') {
  const list = Array.isArray(raw) ? raw : []
  if (!list.length) return []

  const distFrom = (c) =>
    center ? haversineKm(center.lat, center.lon, c.lat, c.lon) : null

  // 同名の候補を1件に集約（bounds あり側を優先し、距離差が近い場合は
  // bounds あり側を残す）
  const byName = new Map()
  for (const c of list) {
    const prev = byName.get(c.name)
    if (!prev) {
      byName.set(c.name, c)
      continue
    }
    const prevHasBbox = prev.boundingbox != null
    const curHasBbox = c.boundingbox != null
    if (prevHasBbox !== curHasBbox) {
      const withBbox = curHasBbox ? c : prev
      const withoutBbox = curHasBbox ? prev : c
      const diffKm =
        distFrom(withBbox) == null || distFrom(withoutBbox) == null
          ? 0
          : Math.abs(distFrom(withBbox) - distFrom(withoutBbox))
      if (diffKm <= BBOX_PREFERENCE_MAX_DIFF_KM) {
        byName.set(c.name, withBbox)
      } else if (center && distFrom(c) < distFrom(prev)) {
        byName.set(c.name, c)
      }
    } else if (center && distFrom(c) < distFrom(prev)) {
      byName.set(c.name, c)
    }
  }

  const withMeta = [...byName.values()].map((c) => ({
    ...c,
    type: '',
    addresstype: '',
    displayName: c.name,
    prefecture: '',
    city: '',
    distanceKm: center ? haversineKm(center.lat, center.lon, c.lat, c.lon) : undefined
  }))

  const dist = (c) => (center ? c.distanceKm : 0)
  const bboxArea = (c) => (c.boundingbox ? calculateBboxAreaKm2(c.boundingbox) : 0)

  let ranked
  const typeLabel = trailingTypeLabel(query)
  if (typeLabel) {
    // 種別一致: 検索語末尾の種別名と facilityTypeLabel が一致する候補を先頭へ
    const isTypeMatch = (c) => facilityTypeLabel(c) === typeLabel
    const matches = withMeta.filter(isTypeMatch)
    const others = withMeta.filter((c) => !isTypeMatch(c))
    // 一致グループ: bbox 面積の降順（キャンパス・施設敷地を優先）→ 距離昇順
    matches.sort((a, b) => bboxArea(b) - bboxArea(a) || dist(a) - dist(b))
    // 非一致グループ: 距離順
    others.sort((a, b) => dist(a) - dist(b))
    ranked = [...matches, ...others]
  } else {
    // 末尾が種別名でない: 従来どおり（距離順・なければ入力順）
    ranked = [...withMeta]
    ranked.sort((a, b) => dist(a) - dist(b))
  }

  return ranked.slice(0, maxCount)
}

/**
 * Overpass 全国名前検索（地名ジオコード補完）。
 * Nominatim 候補のどれも name に検索語を含まない場合に呼ばれる。
 * geocodeCandidates と互換の形状で候補を返す。
 *
 * 一次エンドポイントのみを使う（フォールバック連鎖に乗せない）— 全国規模の
 * 名前正規表現検索を公共サーバーに投げないため。失敗（タイムアウト・通信
 * エラー等）は例外を投げずに空配列を返す — 呼び出し側は Nominatim 通常
 * フローに戻れる
 * @param {string} query 検索語
 * @param {{ center?: { lat: number, lon: number }|null, maxCount?: number }} [options]
 * @returns {Promise<Array>} 候補（見つからなかった・失敗時は空配列）
 */
export async function overpassNameSearch(query, { center = null, maxCount = GEOCODE_CANDIDATE_LIMIT } = {}) {
  const q = (query || '').trim()
  if (!q) return []
  const runSearch = async (term) => {
    const { results } = await executeOverpassQuery(buildNameSearchQuery(term), {
      parse: parseNameSearchResponse,
      // 全国規模の名前検索は既定の armd-01 だけに固定する（ハンバーガーメニューの
      // 「Overpass API」切替の影響を受けない）。公式サーバーに送りたくないため。
      endpoint: 'custom',
      fallback: false
    })
    return results
  }
  try {
    const prepared = prepareNameSearchCandidates(await runSearch(q), center, maxCount, q)
    if (prepared.length > 0) return prepared
    // 全文一致で見つからない場合の救済: 検索語が「地名＋施設種別名」に分解
    // できるときは、地名だけで検索し直し、「地名＋（設置者などの挟み）＋
    // 種別名」の形の名前だけを残す。「島本図書館」→「島本町立図書館」の
    // ように、正式名の途中に「町立」が入る施設が全文一致では漏れるため
    // （ユーザー指摘 2026-12-07）。「関西大学」のような検索は全文一致で
    // 見つかるため、この救済は走らず「関西学院大学」は混ざらない
    const split = splitPlaceTypeQuery(q)
    if (!split) return prepared
    const byPlace = await runSearch(split.place)
    const filtered = (byPlace || []).filter((c) => nameMatchesSplitQuery(c.name, split))
    return prepareNameSearchCandidates(filtered, center, maxCount, q)
  } catch (error) {
    console.warn('[geocode] Overpass 名前検索に失敗しました:', error.message)
    return []
  }
}

// 検索語末尾の施設種別名（trailingTypeLabel）と、その手前の地名部分への
// 分解。「島本図書館」→ { place: '島本', label: '図書館' }。地名部分が
// 2文字未満、または末尾が種別名でない場合は null
export function splitPlaceTypeQuery(query) {
  const q = (query || '').trim()
  const label = trailingTypeLabel(q)
  if (!label || q.length <= label.length) return null
  const place = q.slice(0, q.length - label.length)
  if (place.length < 2) return null
  return { place, label }
}

// 地名と種別名の間に挟まる語（設置者・自治体名の一部）。長いものから試す
const SPLIT_INFIXES = ['町立', '市立', '区立', '県立', '都立', '府立', '村立', '国立', '私立', '町', '市', '区', '村']

// 名前が「地名＋（挟み）＋種別名」の形かどうか。「島本町立図書館」は
// 島本＋町立＋図書館 で true、「関西学院大学」は関西＋学院＋大学 で
// 「学院」が挟み語に無いため false
export function nameMatchesSplitQuery(name, split) {
  if (!name || !split) return false
  if (name.includes(split.place + split.label)) return true
  const i = name.indexOf(split.place)
  if (i < 0) return false
  let rest = name.slice(i + split.place.length)
  for (const infix of SPLIT_INFIXES) {
    if (rest.startsWith(infix)) {
      rest = rest.slice(infix.length)
      break
    }
  }
  return rest.startsWith(split.label)
}

// 同名の候補が「近い位置」で同一施設とみなすためのしきい値（km）。
// prepareNameSearchCandidates の BBOX_PREFERENCE_MAX_DIFF_KM と同じ考え方
// （同名で近い候補は1件、遠い候補は別施設として扱う）。
const SAME_NAME_CLOSE_KM = 2

/**
 * Nominatim の候補と Overpass 全国名前検索の候補を1つの候補リストに統合する。
 *
 * - 重複の集約: 名前が同じで位置が近い（SAME_NAME_CLOSE_KM 以内）候補は同一とみなし1件にする。
 *   範囲（boundingbox）を持つ側を優先する（どちらも範囲の有無が同じなら現在地に近い方）。
 *   名前が同じでも位置が遠い候補は別施設として残す。
 * - 上限: 合計を GEOCODE_CANDIDATE_LIMIT に切り詰める。
 * - 並び順: 現在地（center）がある場合は、検索語と名前が完全一致する候補を
 *   最初に置き、次に自治体レベルの候補（自治体同士は距離順）、その後は距離順。
 *   完全一致の優先は現在地が無い場合も同じ（その場合は他の並びは入力順を保持）。
 *   ユーザー指示 2026-12-07: 部分一致より完全一致を優先する。
 * - Nominatim の候補は、検索語と関係する候補が1件でもある場合は、検索語
 *   （または分解した地名部分）を名前・表示名・住所に含むものだけを残す。
 *   関係する候補が全く無い場合は全て保留する。
 *
 * @param {Array<object>} nominatimCands Nominatim による候補（geocodeCandidates の出力）
 * @param {Array<object>} nameSearchCands Overpass 全国名前検索による候補（overpassNameSearch の出力）
 * @param {{ lat: number, lon: number }|null} [center] 現在地（距離順ソートの基準）
 * @param {string} query 検索語
 * @param {Array<object>} localStations 端末内データで完全一致した駅候補
 * @returns {Array<object>} 統合した候補リスト
 */
export function mergeGeocodeCandidates(nominatimCands, nameSearchCands, center = null, query = '', localStations = []) {
  const nom = Array.isArray(nominatimCands) ? nominatimCands : []
  const nameCands = Array.isArray(nameSearchCands) ? nameSearchCands : []
  // 検索語と無関係な Nominatim 候補の除外: Nominatim は検索語の一部
  // （例:「島本図書館」の「図書館」）だけで全国の同種施設を返すことが
  // ある。検索語（または分解した地名部分）を名前・表示名・住所に含む
  // 候補が1件でもあれば、無関係な Nominatim 候補は落とす。関係する
  // 候補が全く無い場合は Nominatim の判断を残す（通称など、名前検索でも
  // 当たらない検索語へのフォールバック。ユーザー指摘 2026-12-07）
  const qTrim = (query || '').trim()
  let nomPool = nom
  if (qTrim) {
    const split = splitPlaceTypeQuery(qTrim)
    const isRelated = (c) => {
      const hay = [c && c.name, c && c.displayName, c && c.prefecture, c && c.city]
        .filter(Boolean)
        .join(' ')
      if (!hay) return false
      if (hay.includes(qTrim)) return true
      if (split && hay.includes(split.place)) return true
      return false
    }
    if (nom.some(isRelated) || nameCands.some(isRelated)) {
      nomPool = nom.filter(isRelated)
    }
  }
  const local = new Set(localStations)
  const candidates = [...local, ...nomPool, ...nameCands]
  if (!candidates.length) return []

  const distFrom = (c) => (center && c && c.lat != null && c.lon != null) ? haversineKm(center.lat, center.lon, c.lat, c.lon) : null
  const distBetween = (a, b) => haversineKm(a.lat, a.lon, b.lat, b.lon)
  const hasRange = (c) => c && c.boundingbox != null
  const nameOf = (c) => (c && c.name ? c.name.trim() : '')
  const stationName = (c) => nameOf(c).replace(/駅$/, '')
  const stops = candidates.filter((c) => ['駅', 'バス停', '電停', 'バスターミナル'].includes(c.kind))
  const ordered = candidates.filter((c) => c.kind !== '停車位置'
    || !stationName(c)
    || !stops.some((stop) => stationName(stop) === stationName(c) && distBetween(c, stop) <= 0.2))
  const isTransportDetail = (c) => ['ホーム', '駅出入口', '地下鉄出入口', '停車位置'].includes(c.kind)


  // 候補を配列順に処理し、既にある候補と同名で近い場合は統合、そうでなければ追加する。
  const merged = []
  for (const c of ordered) {
    const name = nameOf(c)
    let matched = null
    if (name) {
      let bestIdx = -1
      let bestDist = Infinity
      merged.forEach((rep, i) => {
        if (rep.kind !== c.kind && (isTransportDetail(rep) || isTransportDetail(c))) return
        const stationPair = local.has(rep) !== local.has(c)
        if (stationPair) {
          const external = local.has(rep) ? c : rep
          if (external.kind !== '駅') return
          if (nameOf(rep).replace(/駅$/, '') !== name.replace(/駅$/, '')) return
        } else if (nameOf(rep) !== name) {
          return
        }
        const d = distBetween(c, rep)
        if (d < bestDist) {
          bestDist = d
          bestIdx = i
        }
      })
      if (bestIdx >= 0 && bestDist <= (local.has(c) !== local.has(merged[bestIdx]) ? 0.2 : SAME_NAME_CLOSE_KM)) {
        matched = merged[bestIdx]
      }
    }
    if (matched) {
      if (local.has(matched)) continue
      const cHas = hasRange(c)
      const mHas = hasRange(matched)
      if (cHas !== mHas) {
        merged[merged.indexOf(matched)] = cHas ? c : matched
      } else {
        const dC = distFrom(c)
        const dM = distFrom(matched)
        if (dC != null && dM != null && dC < dM) {
          merged[merged.indexOf(matched)] = c
        }
      }
    } else {
      merged.push(c)
    }
  }

  // 並び順: 完全一致（名前 === 検索語）を最優先し、次に自治体レベル、
  // その後は現在地からの距離順。現在地が無い場合は完全一致だけを前に出し、
  // 他は入力順（Nominatim 先、名前検索後）を保持する
  const q = String(query || '').trim()
  const exactOf = (c) => {
    if (local.has(c)) return -1
    if (!q) return 1
    const name = nameOf(c)
    const exact = c.kind === '駅'
      ? name.replace(/駅$/, '') === q.replace(/駅$/, '')
      : name === q
    return exact ? 0 : 1
  }
  const lowerPriority = (c) => {
    if (!q) return 0
    if (c.kind === '道路') return exactOf(c) === 0 ? 0 : 1
    if (!isTransportDetail(c) || /出口|入口|ホーム|乗り場|のりば|番線|[A-Z]\d+/i.test(q)) return 0
    return stops.some((stop) => stationName(stop) === q.replace(/駅$/, '')
      && distBetween(c, stop) <= 0.2) ? 1 : 0
  }
  const compareMatch = (a, b) => lowerPriority(a) - lowerPriority(b) || exactOf(a) - exactOf(b)
  if (center) {
    merged.sort((a, b) => {
      const match = compareMatch(a, b)
      if (match) return match
      // 自治体レベルの候補は地区などの候補より先に表示する（距離より優先）
      const ma = isMunicipalityCandidate(a) ? 0 : 1
      const mb = isMunicipalityCandidate(b) ? 0 : 1
      if (ma !== mb) return ma - mb
      return (distFrom(a) ?? Infinity) - (distFrom(b) ?? Infinity)
    })
  } else if (q || local.size) {
    merged.sort(compareMatch)
  }

  return merged.slice(0, GEOCODE_CANDIDATE_LIMIT)
}

export function squareBboxAround(center, sideKm = 1.5) {
  const { lat, lon } = center
  const KM_PER_DEG = (Math.PI / 180) * EARTH_RADIUS_KM
  const latRad = (lat * Math.PI) / 180
  const halfLat = sideKm / 2 / KM_PER_DEG
  const halfLon = sideKm / 2 / (KM_PER_DEG * Math.cos(latRad))
  return {
    south: lat - halfLat,
    west: lon - halfLon,
    north: lat + halfLat,
    east: lon + halfLon
  }
}

/**
 * (#63) ジオコード結果から検索エリア（BBOX）を決定する。
 * 結果の boundingbox が有効で、面積が thresholdKm2 km² 以上ならそのまま使う。
 * それ未満（駅など点状の小さな範囲）なら、ジオコード点を中心にした
 * 約 sideKm km 正方形に拡大して使う。
 * @param {object} result geocode() の戻り値 { lat, lon, displayName, type, boundingbox }
 * @param {{ sideKm?: number, thresholdKm2?: number }} [options]
 * @returns {{south: number, west: number, north: number, east: number}}
 */
export function searchAreaFromGeocode(result, { sideKm = 1.5, thresholdKm2 = 1 } = {}) {
  const bbox = result.boundingbox
  if (bbox && isValidBbox(bbox) && calculateBboxAreaKm2(bbox) >= thresholdKm2) {
    return bbox
  }
  return squareBboxAround({ lat: result.lat, lon: result.lon }, sideKm)
}

// ---------- around 検索（自治体以外の場所指定） ----------
//
// 場所指定が自治体（市区町村などの行政区域）でない場合（駅・寺社仏閣など
// ポリゴンを持つ地物を含む）、bbox ではなく中心座標からの around
// （半径）検索にする（ユーザー依頼 2026-12-16）。Overpass クエリの範囲指定を
// (around:radiusM,lat,lon) 形式にする（overpass.js の areaFilter）。
// 検索エリアの bbox は「半径×2（直径）の一辺の正方形」とし、地図表示
// （オーバーレイ・fitBounds）が半径に合わせて見えるようにする。bbox.around
// に半径情報のメタデータを載せ、クエリ生成側と2段階検索側が参照する。

// 最初の検索半径（m）。結果が上限以下なら AROUND_EXPANDED_RADIUS_M まで広げる
export const AROUND_INITIAL_RADIUS_M = 1000
// 2段階検索で広げる場合の半径（m）
export const AROUND_EXPANDED_RADIUS_M = 2000
// この件数を超えたら広げない（1.0km の結果をそのまま使う）
export const AROUND_EXPAND_MAX_RESULTS = 1000

/**
 * around 検索の検索エリア（bbox + around メタデータ）を生成する。
 * bbox は中心点を中心に半径×2（直径）の一辺の正方形。
 * @param {{lat: number, lon: number}|null} center 中心点
 * @param {{ radiusM?: number }} [options]
 * @returns {{south:number, west:number, north:number, east:number,
 *   around: { radiusM: number, maxRadiusM: number, lat: number, lon: number }}|null}
 *   中心点が無効なら null
 */
export function aroundSearchArea(center, { radiusM = AROUND_INITIAL_RADIUS_M } = {}) {
  if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)) return null
  return {
    ...squareBboxAround(center, (2 * radiusM) / 1000),
    around: {
      radiusM,
      maxRadiusM: AROUND_EXPANDED_RADIUS_M,
      lat: center.lat,
      lon: center.lon
    }
  }
}

/**
 * ジオコード候補（自治体以外の地物）から around 検索エリアを決定する。
 * 座標が無い候補は null（呼び出し側で searchAreaFromGeocode 等へフォールバック）。
 * @param {object} result { lat, lon, ... }
 * @param {{ radiusM?: number }} [options]
 * @returns {object|null} aroundSearchArea と同じ形式（無効なら null）
 */
export function searchAreaAroundGeocode(result, { radiusM = AROUND_INITIAL_RADIUS_M } = {}) {
  if (!result || !Number.isFinite(result.lat) || !Number.isFinite(result.lon)) return null
  return aroundSearchArea({ lat: result.lat, lon: result.lon }, { radiusM })
}

/**
 * 距離計算・並び替えの中心点を算出する。
 *
 * bbox.center（自治体の代表点、municipalities.json 由来）が妥当な
 * { lat, lon } ならそれを返し、無ければ bbox の中心（従来計算）に
 * フォールバックする。bbox が無い・不正なら null を返す。
 *
 * @param {object|null} bbox { south, north, west, east, center? }
 * @returns {{ lat: number, lon: number }|null}
 */
export function searchCenterOf(bbox) {
  if (!bbox || !isValidBbox(bbox)) return null
  const c = bbox.center
  if (c && typeof c.lat === 'number' && Number.isFinite(c.lat) && typeof c.lon === 'number' && Number.isFinite(c.lon)) {
    return { lat: c.lat, lon: c.lon }
  }
  return { lat: (bbox.south + bbox.north) / 2, lon: (bbox.west + bbox.east) / 2 }
}

/**
 * fitBoundsでそのbboxが収まるズーム水準を（近似で）算出する。
 *
 * 確定場所への中心点移動（panTo + zoomTo）で、範囲の手がかりを失わないよう
 * 「従来のfitBoundsでbboxが画面に収まるズーム」を参照する。Web-Mercatorの
 * 世界サイズ（40075016.686m）と1度あたりのメートル数（緯度方向は約111320m、
 * 経度方向はその値 × cos(緯度)）で、paddingを差し引いた表示領域にbboxが
 * 両方向に収まる最大のズームを算出し、maxZoomで切り上げる。
 *
 * @param {object} bbox { south, north, west, east }
 * @param {{ width?: number, height?: number, padding?: number, maxZoom?: number }} [options]
 * @returns {number|null} bboxが無効ならnull
 */
export function bboxFitZoom(bbox, { width = 100, height = 100, padding = 40, maxZoom = 17 } = {}) {
  if (!bbox || !isValidBbox(bbox)) return null
  const lat = (bbox.south + bbox.north) / 2
  const metersEast = (bbox.east - bbox.west) * 111320 * Math.cos((lat * Math.PI) / 180)
  const metersNorth = (bbox.north - bbox.south) * 111320
  const world = 40075016.686
  const availW = Math.max(width - padding * 2, 1)
  const availH = Math.max(height - padding * 2, 1)
  const zW = Math.log2((world * availW) / (metersEast * width))
  const zH = Math.log2((world * availH) / (metersNorth * height))
  return Math.min(maxZoom, zW, zH)
}

/**
 * 地名が行政区域かどうかを判定
 * Nominatimのtypeが行政区域を表すかチェック
 */
export function isAdministrativeBoundary(type) {
  const adminTypes = [
    'country', 'state', 'region', 'county',
    'city', 'town', 'village', 'suburb',
    'municipality', 'borough', 'district'
  ]
  return adminTypes.includes(type)
}

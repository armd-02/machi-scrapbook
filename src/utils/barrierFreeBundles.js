/**
 * (#62 以降) バリアフリー検索 — 歩道ウェイ束ねユーティリティ
 *
 * バリアフリー検索で歩道ウェイ（highway=footway / path / pedestrian）が
 * 連続して多すぎるため、表示時に1枚のカードへ束ねるためのロジック。
 * 登録データは個別ウェイのまま（parseBarrierFreeResponse / toStandardResults
 * の出力を変更しない）、この関数で表示用の束ねを再計算する。
 *
 * 束ねの条件:
 * - 端点（geometry の最初/最後の頂点）が一致する（snapM 以内、既定は厳密一致）
 * - 束ねキー（highway 種別 + tactile_paving）が同じウェイ同士
 *
 * 束ね結果（1束ね = 1カード分）:
 * - representative: 代表座標（束ねを構成する頂点のうち検索中心からの最寄り点）
 * - distanceKm: 代表座標までの距離（km。検索中心が無い場合は null）
 * - segmentCount: 区間数（束ねを構成するウェイ数）
 * - totalLengthM: 合計延長（メートル）
 * - highway / typeLabel: 種別（タグ値と日本語ラベル）
 * - tactile: tactile_paving（'yes' / 'no' / null）
 * - wayIds: 構成ウェイID一覧（'way/123' 形式）
 * - name: 名前（構成ウェイのうち最初に見つかる非空の name。無ければ null）
 *
 * (bf-way-bundle-books) 登録済みウェイ（スクラップブック・公開マップ）用の
 * bundleRegisteredWays も同じファイルに置く。登録アイテムには geometry が
 * 無いため端点一致ではなく代表点間の距離で連結する（詳細は同関数のコメント）。
 */

import { haversineKm } from './nearbyCandidates'

// 束ね対象とする歩道系の highway 値（barrierFreeResults.isFootwayWay の拡張。
// 歩行者専用道路も連続ウェイになり得るため対象に含める）
export const BUNDLEABLE_HIGHWAYS = ['footway', 'path', 'pedestrian']

const HIGHWAY_TYPE_LABELS = {
  footway: '歩道',
  path: '歩行者用通路',
  pedestrian: '歩行者専用道路'
}

// tactile_paving タグの正規化（barrierFree.js の normalizeTactile と同じ規則）
function normalizeTactile(tags) {
  const v = tags?.tactile_paving
  return v === 'yes' || v === 'no' ? v : null
}

/**
 * 束ね対象のウェイか（共通結果形状の element）。
 * type=way かつ highway が BUNDLEABLE_HIGHWAYS のいずれか。
 * @param {object} result
 * @returns {boolean}
 */
export function isBundleableWay(result) {
  return !!result
    && result.type === 'way'
    && Array.isArray(result.bf?.geometry)
    && result.bf.geometry.length >= 2
    && BUNDLEABLE_HIGHWAYS.includes(result.tags?.highway)
}

// 座標の量子化（端点一致の判定キー用）。1e-6 度 ≒ 0.1m のグリッドに丸める。
// OSM で共有されるノード座標は正確に一致するため、既定の snapM=0 でも
// 隣接ウェイは正しく連結される。
function quantKey(lat, lon, snapM) {
  if (snapM > 0) {
    // snapM を度数に概算変換してグリッドサイズにする（緯度基準・経度は cos 補正）
    const degLat = snapM / 111320
    const cos = Math.max(Math.cos((lat * Math.PI) / 180), 0.01)
    const degLon = snapM / (111320 * cos)
    return `${Math.round(lat / degLat)},${Math.round(lon / degLon)}`
  }
  return `${lat.toFixed(6)},${lon.toFixed(6)}`
}

// ハバースイン法による2点間距離（メートル）
function haversineM(lat1, lon1, lat2, lon2) {
  return haversineKm(lat1, lon1, lat2, lon2) * 1000
}

/**
 * ウェイのジオメトリから概算長（メートル）を計算する。
 * bf.lengthM が無い・不正な場合のフォールバック。
 * @param {Array<[number, number]>} geometry - [[lon, lat], ...]
 */
function geometryLengthM(geometry) {
  let total = 0
  for (let i = 1; i < geometry.length; i++) {
    const [lon1, lat1] = geometry[i - 1]
    const [lon2, lat2] = geometry[i]
    total += haversineM(lat1, lon1, lat2, lon2)
  }
  return total
}

/**
 * 入力要素から束ねロジック用の正規化ウェイを作る。対象外は null。
 * @param {object} result 共通結果形状（type: 'way', bf.geometry, tags, name, osmId）
 * @returns {{ osmId: string, geometry: Array, highway: string, tactile: string|null,
 *   name: string|null, lengthM: number }|null}
 */
function normalizeWay(result) {
  if (!isBundleableWay(result)) return null
  const geometry = result.bf.geometry
  const tags = result.tags || {}
  const declared = result.bf.lengthM
  const lengthM = typeof declared === 'number' && Number.isFinite(declared) && declared >= 0
    ? declared
    : geometryLengthM(geometry)
  const name = (result.name || tags.name || tags['name:ja'] || '').trim()
  return {
    osmId: result.osmId || `way/${result.id}`,
    geometry,
    highway: tags.highway,
    tactile: normalizeTactile(tags),
    name: name || null,
    lengthM
  }
}

/**
 * 束ねキー（同じキーのウェイ同士だけを連結する）。
 * highway 種別 + tactile_paving の組み合わせ。
 */
function bundleKey(way) {
  return `${way.highway}|${way.tactile ?? ''}`
}

// ----- Union-Find -----
function makeUnionFind(n) {
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x) => {
    let r = x
    while (parent[r] !== r) r = parent[r]
    while (parent[x] !== r) {
      const next = parent[x]
      parent[x] = r
      x = next
    }
    return r
  }
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  return { find, union }
}

/**
 * 歩道ウェイを束ねる。
 *
 * @param {Array<object>} results バリアフリー検索結果（共通結果形状。
 *   parseBarrierFreeResponse / toStandardResults の出力）。way 以外の要素は
 *   無視される。
 * @param {{ lat: number, lon: number }|null} center 検索中心（代表座標と
 *   距離の基準）。null の場合は代表座標 = 最初のウェイの最初の頂点、
 *   distanceKm = null。
 * @param {{ snapM?: number }} [options]
 *   snapM: 端点一致の許容距離（メートル）。0（既定）は厳密一致（1e-6 度
 *   量子化）。OSM の共有ノードは正確に一致するため通常は 0 でよい。
 * @returns {Array<object>} 束ねの配列。distanceKm 昇順 → wayIds 辞書順。
 *   各束ね: { representative: {lat, lon}, distanceKm, segmentCount,
 *   totalLengthM, highway, typeLabel, tactile, wayIds, name }
 */
export function bundleSidewalkWays(results, center, options = {}) {
  const list = Array.isArray(results) ? results : []
  const snapM = Number.isFinite(options.snapM) && options.snapM > 0 ? options.snapM : 0

  // 正規化して重複 osmId を除く（先出を優先）
  const ways = []
  const seen = new Set()
  for (const r of list) {
    const w = normalizeWay(r)
    if (!w) continue
    if (seen.has(w.osmId)) continue
    seen.add(w.osmId)
    ways.push(w)
  }
  if (ways.length === 0) return []

  // 端点 → ウェイ番号 の索引（snapM > 0 のときは近傍グリッドも見る）
  const endpointIndex = new Map()
  const addEndpoint = (wayIdx, pt) => {
    const [lon, lat] = pt
    const key = quantKey(lat, lon, snapM)
    const arr = endpointIndex.get(key)
    if (arr) arr.push(wayIdx)
    else endpointIndex.set(key, [wayIdx])
  }
  ways.forEach((w, i) => {
    addEndpoint(i, w.geometry[0])
    addEndpoint(i, w.geometry[w.geometry.length - 1])
  })

  // 端点が一致し、束ねキーが同じウェイ同士を Union-Find で結合する。
  // ウェイの向き（始点/終点の前後）は関係ない: 両端点のいずれかで照合する。
  const uf = makeUnionFind(ways.length)
  const neighborOffsets = snapM > 0 ? [-1, 0, 1] : [0]
  for (let i = 0; i < ways.length; i++) {
    const w = ways[i]
    const ki = bundleKey(w)
    for (const pt of [w.geometry[0], w.geometry[w.geometry.length - 1]]) {
      const [lon, lat] = pt
      const baseKey = quantKey(lat, lon, snapM)
      for (const dLat of neighborOffsets) {
        for (const dLon of neighborOffsets) {
          const nk = snapM > 0
            ? (() => {
                const degLat = snapM / 111320
                const cos = Math.max(Math.cos((lat * Math.PI) / 180), 0.01)
                const degLon = snapM / (111320 * cos)
                return `${Math.round(lat / degLat) + dLat},${Math.round(lon / degLon) + dLon}`
              })()
            : baseKey
          const bucket = endpointIndex.get(nk)
          if (!bucket) continue
          for (const j of bucket) {
            if (j === i) continue
            if (bundleKey(ways[j]) !== ki) continue
            uf.union(i, j)
          }
        }
      }
    }
  }

  // ルートごとにグループ化
  const groups = new Map()
  ways.forEach((w, i) => {
    const root = uf.find(i)
    const arr = groups.get(root)
    if (arr) arr.push(i)
    else groups.set(root, [i])
  })

  const hasCenter = !!center && Number.isFinite(center.lat) && Number.isFinite(center.lon)

  const bundles = [...groups.values()].map((indices) => {
    const members = indices.map((i) => ways[i])
    const first = members[0]

    // 代表座標: 全頂点のうち検索中心からの最寄り点。中心が無ければ最初の頂点
    let representative = null
    let distanceKm = null
    for (const w of members) {
      for (const [lon, lat] of w.geometry) {
        if (!hasCenter) {
          representative = representative ?? { lat, lon }
          break
        }
        const d = haversineKm(center.lat, center.lon, lat, lon)
        if (distanceKm == null || d < distanceKm) {
          distanceKm = d
          representative = { lat, lon }
        }
      }
    }

    const name = members.find((w) => w.name)?.name ?? null
    const totalLengthM = Math.round(members.reduce((sum, w) => sum + w.lengthM, 0))

    return {
      representative,
      distanceKm: hasCenter ? distanceKm : null,
      segmentCount: members.length,
      totalLengthM,
      highway: first.highway,
      typeLabel: HIGHWAY_TYPE_LABELS[first.highway] ?? first.highway,
      tactile: first.tactile,
      wayIds: members.map((w) => w.osmId),
      name
    }
  })

  bundles.sort((a, b) => {
    const da = a.distanceKm ?? Infinity
    const db = b.distanceKm ?? Infinity
    if (da !== db) return da - db
    const aa = a.wayIds.join(',')
    const bb = b.wayIds.join(',')
    return aa < bb ? -1 : aa > bb ? 1 : 0
  })
  return bundles
}

// ----- (bf-way-bundle-books) 登録済みウェイの束ね -----

// 登録済みウェイの連結判定に使う代表点間距離のしきい値（メートル）。
//
// bundleSidewalkWays と違い、登録アイテム（スクラップブックの登録済みウェイ・
// 公開マップのメモ行）には geometry が無いため端点一致で連結判定ができない。
// 代わりにアイテムの代表点（lat/lon。ウェイは頂点の平均座標）の彼此の距離が
// この値以内なら連結とする。典型的な区間長は 20〜150m で、接続された2区間なら
// 代表点間距離は高々 (lenA+lenB)/2 なので、この値で大部分の接続ケースをカバーできる。
// 並行した別の歩道が誤って同じ束ねに入ることはないわけではない（表示時の近似。
// 束ねカードから構成ウェイを確認・展開できる）。登録データは変更しない。
export const REGISTERED_LINK_MAX_M = 150

/**
 * 登録済みウェイを表示時に束ねる（スクラップブック画面・公開マップ用）。
 *
 * bundleSidewalkWays と同じ出力形状（束ねごとのカード1枚分）を返すが、登録
 * アイテムの形 { type, id, name, lat, lon, tags } から作る。束ねの条件:
 * - type=way かつ highway が BUNDLEABLE_HIGHWAYS（footway/path/pedestrian）
 * - 代表点（lat/lon）が有限値（座標無しのアイテムは束ね対象外）
 * - 束ねキー（highway 種別 + tactile_paving）が同じ
 * - 代表点彼此の距離が linkMaxM（既定 REGISTERED_LINK_MAX_M）以内
 *   → single-linkage（A-B が近く B-C が近いなら A-C が遠くても同じ束ね）
 *
 * 同じウェイ（type/id）が複数冊子に登録されている場合は1区間として数える
 * （先出を優先）。束ねの並びは wayIds 辞書順（距離基準の並び替えは無し）。
 * totalLengthM / distanceKm は常に null（geometry・検索中心が無い）。
 *
 * @param {Array<object>} items 表示アイテム（type, id, name, lat, lon, tags）
 * @param {{ linkMaxM?: number }} [options]
 * @returns {Array<object>} bundleSidewalkWays と同じ形状の束ねの配列
 */
export function bundleRegisteredWays(items, options = {}) {
  const linkMaxM = Number.isFinite(options.linkMaxM) && options.linkMaxM > 0
    ? options.linkMaxM
    : REGISTERED_LINK_MAX_M

  // 正規化して重複 osmId を除く（先出を優先）。複数冊子に同じウェイが登録
  // されているアイテム（bookId が違う）も束ねでは1区間として数える
  const ways = []
  const seen = new Set()
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.type !== 'way') continue
    if (!BUNDLEABLE_HIGHWAYS.includes(item.tags?.highway)) continue
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue
    const osmId = `${item.type}/${item.id}`
    if (seen.has(osmId)) continue
    seen.add(osmId)
    const name = (item.name || item.tags?.name || item.tags?.['name:ja'] || '').trim()
    ways.push({
      osmId,
      lat: item.lat,
      lon: item.lon,
      highway: item.tags.highway,
      tactile: normalizeTactile(item.tags),
      name: name || null
    })
  }
  if (ways.length === 0) return []

  // 束ねキーが同じ && 代表点間距離が linkMaxM 以内のウェイ同士を Union-Find で
  // 結合する（登録数程度なら全組み合わせで十分）
  const uf = makeUnionFind(ways.length)
  for (let i = 0; i < ways.length; i++) {
    for (let j = i + 1; j < ways.length; j++) {
      if (bundleKey(ways[i]) !== bundleKey(ways[j])) continue
      if (haversineM(ways[i].lat, ways[i].lon, ways[j].lat, ways[j].lon) <= linkMaxM) {
        uf.union(i, j)
      }
    }
  }

  // ルートごとにグループ化
  const groups = new Map()
  ways.forEach((w, i) => {
    const root = uf.find(i)
    const arr = groups.get(root)
    if (arr) arr.push(i)
    else groups.set(root, [i])
  })

  const bundles = [...groups.values()].map((indices) => {
    const members = indices.map((i) => ways[i])
    const first = members[0]
    // 代表座標: 全メンバーの代表点の重心（geometry が無く頂点を選べないため）
    const lat = members.reduce((sum, w) => sum + w.lat, 0) / members.length
    const lon = members.reduce((sum, w) => sum + w.lon, 0) / members.length
    return {
      representative: { lat, lon },
      distanceKm: null,
      segmentCount: members.length,
      totalLengthM: null,
      highway: first.highway,
      typeLabel: HIGHWAY_TYPE_LABELS[first.highway] ?? first.highway,
      tactile: first.tactile,
      wayIds: members.map((w) => w.osmId),
      name: members.find((w) => w.name)?.name ?? null
    }
  })

  bundles.sort((a, b) => {
    const aa = a.wayIds.join(',')
    const bb = b.wayIds.join(',')
    return aa < bb ? -1 : aa > bb ? 1 : 0
  })
  return bundles
}
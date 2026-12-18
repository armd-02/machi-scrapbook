import { describe, it, expect } from 'vitest'
import {
  BARRIER_FREE_CATEGORY,
  BARRIER_FREE_PURPOSE,
  isBarrierFreeCriteria,
  toStandardResults,
  parseBarrierFreeResponse,
  barrierFreeTypeLabel,
  tactileStatus,
  lengthLabel,
  signalLabels,
  filterByBbox,
  kerbHeightClass,
  barrierFreeGroup,
  tactilePavingState,
  hasBarrierFreeFeature
} from '../barrierFreeResults'
import { wheelchairState } from '../accessibility'

/**
 * (#62) バリアフリー検索 第3ピース:
 * 結果の正規化（toStandardResults / parseBarrierFreeResponse）と
 * 一覧表示用ユーティリティ（ラベル・点字ブロック・長さ・案内）をテストする。
 */

// ===== パース済み要素（parseBarrierFreeElements の出力形状） =====
const footway = {
  kind: 'way',
  osmId: 'way/100',
  geometry: [[135.0, 34.0], [135.01, 34.01], [135.02, 34.0]],
  tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' },
  tactile: 'yes',
  lengthM: 152
}

const kerbNode = {
  kind: 'node',
  osmId: 'node/200',
  geometry: [135.1, 34.1],
  tags: { barrier: 'kerb' },
  kerb: null,
  hasSound: false,
  hasVibration: false,
  tactile: null
}

const soundNode = {
  kind: 'node',
  osmId: 'node/300',
  geometry: [135.2, 34.2],
  tags: { traffic_signals: 'sound', 'traffic_signals:sound': 'yes' },
  kerb: null,
  hasSound: true,
  hasVibration: false,
  tactile: null
}

// (#70) 対応施設（車いす属性のある施設）の relation（geometry は center の1点）
const facilityRelation = {
  kind: 'relation',
  osmId: 'relation/400',
  geometry: [135.05, 34.05],
  tags: { name: '駅前ビル', wheelchair: 'yes' },
  kerb: null,
  hasSound: false,
  hasVibration: false,
  tactile: null
}

/** 整形済み要素1つを共通結果形状に変換するヘルパー */
const standard = (el) => toStandardResults([el])[0]

describe('isBarrierFreeCriteria', () => {
  it('カテゴリが barrier_free なら true（目的なしでも）', () => {
    expect(isBarrierFreeCriteria('barrier_free', '')).toBe(true)
  })
  it('目的が「バリアフリー」なら true（カテゴリなしでも）', () => {
    expect(isBarrierFreeCriteria('', 'バリアフリー')).toBe(true)
  })
  it('通常のカテゴリ・目的は false', () => {
    expect(isBarrierFreeCriteria('cafe', '')).toBe(false)
    expect(isBarrierFreeCriteria('', '遊ぶ')).toBe(false)
    expect(isBarrierFreeCriteria(undefined, undefined)).toBe(false)
  })
  it('定数がカテゴリid・目的名と一致する', () => {
    expect(BARRIER_FREE_CATEGORY).toBe('barrier_free')
    expect(BARRIER_FREE_PURPOSE).toBe('バリアフリー')
  })
})

describe('toStandardResults', () => {
  it('way を共通結果形状に正規化する（id/type/lat/lon/name/osmId/bf）', () => {
    const [r] = toStandardResults([footway])
    expect(r.type).toBe('way')
    expect(r.id).toBe(100)
    expect(r.osmId).toBe('way/100')
    expect(r.tags).toBe(footway.tags)
    expect(r.name).toBe('中央通り歩道')
    // lat/lon は頂点の平均（近似中心点）
    expect(r.lon).toBeCloseTo((135.0 + 135.01 + 135.02) / 3, 10)
    expect(r.lat).toBeCloseTo((34.0 + 34.01 + 34.0) / 3, 10)
    expect(r.bf.kind).toBe('way')
    expect(r.bf.lengthM).toBe(152)
    expect(r.bf.tactile).toBe('yes')
    expect(r.bf.geometry).toBe(footway.geometry)
    // way には案内信号・縁石の情報がない
    expect(r.bf.hasSound).toBe(false)
    expect(r.bf.hasVibration).toBe(false)
  })

  it('node を共通結果形状に正規化する（正確な lat/lon）', () => {
    const [r] = toStandardResults([kerbNode])
    expect(r.type).toBe('node')
    expect(r.id).toBe(200)
    expect(r.lat).toBe(34.1)
    expect(r.lon).toBe(135.1)
    expect(r.name).toBeNull()
    expect(r.bf.kind).toBe('node')
    expect(r.bf.lengthM).toBeNull()
    expect(r.bf.hasSound).toBe(false)
  })

  it('name タグが無い場合は name:ja を使う', () => {
    const [r] = toStandardResults([{
      ...kerbNode,
      tags: { barrier: 'kerb', 'name:ja': '駅前交差点' }
    }])
    expect(r.name).toBe('駅前交差点')
  })

  it('name 系タグが皆無なら name は null', () => {
    const [r] = toStandardResults([footway])
    expect(toStandardResults([{ ...footway, tags: { highway: 'footway' } }])[0].name).toBeNull()
    expect(r.name).toBe('中央通り歩道')
  })

  it('空・未定義の入力は空配列を返す', () => {
    expect(toStandardResults([])).toEqual([])
    expect(toStandardResults(undefined)).toEqual([])
  })

  it('混在した要素も全て変換される', () => {
    const out = toStandardResults([footway, kerbNode, soundNode])
    expect(out).toHaveLength(3)
    expect(out.map((r) => r.type)).toEqual(['way', 'node', 'node'])
    expect(out.map((r) => r.id)).toEqual([100, 200, 300])
  })

  it('(#70) relation を共通結果形状に正規化する（lat/lon は center、点として扱える）', () => {
    const [r] = toStandardResults([facilityRelation])
    expect(r.type).toBe('relation')
    expect(r.id).toBe(400)
    expect(r.osmId).toBe('relation/400')
    expect(r.lat).toBe(34.05)
    expect(r.lon).toBe(135.05)
    expect(r.name).toBe('駅前ビル')
    expect(r.bf.kind).toBe('relation')
    expect(r.bf.lengthM).toBeNull()
    expect(r.bf.hasSound).toBe(false)
    expect(r.bf.hasVibration).toBe(false)
    expect(r.bf.geometry).toBe(facilityRelation.geometry)
  })
})

describe('parseBarrierFreeResponse', () => {
  it('Overpass応答JSONを共通結果形状にパースする（executeOverpassQueryのparse用）', () => {
    const data = {
      version: 0.6,
      elements: [
        {
          type: 'way',
          id: 100,
          tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' },
          geometry: [
            { lon: 135.0, lat: 34.0 },
            { lon: 135.01, lat: 34.01 }
          ]
        },
        {
          type: 'node',
          id: 300,
          tags: { traffic_signals: 'sound', 'traffic_signals:sound': 'yes' },
          lat: 34.2,
          lon: 135.2
        },
        // geometry が無いウェイは除外される（parseBarrierFreeElements の仕様）
        { type: 'way', id: 999, tags: { highway: 'footway' } }
      ]
    }
    const out = parseBarrierFreeResponse(data)
    expect(out).toHaveLength(2)
    const [way, node] = out
    // SET_RESULTS に渡される共通結果形状（id/type/tags/lat/lon/name/osmId/bf）
    expect(way.type).toBe('way')
    expect(way.id).toBe(100)
    expect(way.osmId).toBe('way/100')
    expect(way.name).toBe('中央通り歩道')
    expect(way.tags).toEqual({ highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' })
    expect(way.bf.tactile).toBe('yes')
    expect(way.bf.lengthM).toBeGreaterThan(0)
    expect(node.type).toBe('node')
    expect(node.id).toBe(300)
    expect(node.osmId).toBe('node/300')
    expect(node.bf.hasSound).toBe(true)
    expect(node.lat).toBe(34.2)
  })

  it('data が空なら空配列を返す', () => {
    expect(parseBarrierFreeResponse(null)).toEqual([])
    expect(parseBarrierFreeResponse({})).toEqual([])
    expect(parseBarrierFreeResponse({ elements: [] })).toEqual([])
  })

  it('(#70) relation（center 座標）も結果に入り、既存対象との重複は type+id で1件に統合される', () => {
    const data = {
      version: 0.6,
      elements: [
        {
          type: 'relation',
          id: 400,
          center: { lon: 135.05, lat: 34.05 },
          tags: { name: '駅前ビル', wheelchair: 'yes' }
        },
        {
          type: 'node',
          id: 300,
          tags: { amenity: 'toilets', wheelchair: 'yes' },
          lat: 34.2,
          lon: 135.2
        },
        // 同一ノードの重複（wheelchair=yes と toilets:wheelchair で2回取得されたケース）
        {
          type: 'node',
          id: 300,
          tags: { amenity: 'toilets', wheelchair: 'yes', 'toilets:wheelchair': 'yes' },
          lat: 34.2,
          lon: 135.2
        }
      ]
    }
    const out = parseBarrierFreeResponse(data)
    expect(out).toHaveLength(2)
    const rel = out.find((r) => r.type === 'relation')
    expect(rel).toBeTruthy()
    expect(rel.id).toBe(400)
    expect(rel.osmId).toBe('relation/400')
    expect(rel.lat).toBe(34.05)
    expect(rel.lon).toBe(135.05)
    expect(rel.bf.kind).toBe('relation')
    // ノードは1件に統合されている
    expect(out.filter((r) => r.type === 'node')).toHaveLength(1)
  })
})

describe('barrierFreeTypeLabel', () => {
  // --- (#70) 追加対象 ---

  it('highway=elevator の way → エレベーター', () => {
    expect(barrierFreeTypeLabel(standard({
      ...footway,
      osmId: 'way/200',
      tags: { highway: 'elevator' }
    }))).toBe('エレベーター')
  })

  it('highway=steps の way → 階段', () => {
    expect(barrierFreeTypeLabel(standard({
      ...footway,
      osmId: 'way/201',
      tags: { highway: 'steps' }
    }))).toBe('階段')
  })

  it('amenity=toilets の way → トイレ', () => {
    expect(barrierFreeTypeLabel(standard({
      ...footway,
      osmId: 'way/202',
      tags: { amenity: 'toilets' }
    }))).toBe('トイレ')
  })

  it('parking_space=disabled の way → 車椅子用駐車場', () => {
    expect(barrierFreeTypeLabel(standard({
      ...footway,
      osmId: 'way/203',
      tags: { parking_space: 'disabled' }
    }))).toBe('車椅子用駐車場')
  })

  it('ramp:wheelchair が付いた way → スロープ', () => {
    expect(barrierFreeTypeLabel(standard({
      ...footway,
      osmId: 'way/204',
      tags: { 'ramp:wheelchair': 'yes' }
    }))).toBe('スロープ')
  })

  it('highway=pedestrian の way → 歩行者専用道路（iD の「歩行者天国」ではなく）', () => {
    expect(barrierFreeTypeLabel(standard({
      ...footway,
      osmId: 'way/206',
      tags: { highway: 'pedestrian' }
    }))).toBe('歩行者専用道路')
  })

  it('highway=elevator の node → エレベーター', () => {
    expect(barrierFreeTypeLabel(standard({
      ...kerbNode,
      osmId: 'node/300',
      tags: { highway: 'elevator' }
    }))).toBe('エレベーター')
  })

  it('amenity=toilets の node → トイレ', () => {
    expect(barrierFreeTypeLabel(standard({
      ...kerbNode,
      osmId: 'node/301',
      tags: { amenity: 'toilets' }
    }))).toBe('トイレ')
  })

  it('parking_space=disabled の node → 車椅子用駐車場', () => {
    expect(barrierFreeTypeLabel(standard({
      ...kerbNode,
      osmId: 'node/302',
      tags: { parking_space: 'disabled' }
    }))).toBe('車椅子用駐車場')
  })

  it('ramp:wheelchair=yes の node → スロープ', () => {
    expect(barrierFreeTypeLabel(standard({
      ...kerbNode,
      osmId: 'node/303',
      tags: { 'ramp:wheelchair': 'yes' }
    }))).toBe('スロープ')
  })

  it('#70: ramp:wheelchair=no の node はスロープと表示されない', () => {
    expect(barrierFreeTypeLabel(standard({
      ...kerbNode,
      osmId: 'node/304',
      tags: { 'ramp:wheelchair': 'no' }
    }))).toBe('バリアフリー要素')
  })

  it('#70: ramp:wheelchair の未知の値の node はスロープと表示されない', () => {
    expect(barrierFreeTypeLabel(standard({
      ...kerbNode,
      osmId: 'node/305',
      tags: { 'ramp:wheelchair': 'left' }
    }))).toBe('バリアフリー要素')
  })
  it('undefined でもクラッシュしない', () => {
    expect(barrierFreeTypeLabel(undefined)).toBe('バリアフリー要素')
  })
})

// ===== 縁石の高さ分類（kerbHeightClass） =====

/** 共通結果形状の縁石ノードを作るヘルパー（bf.kerb と tags を指定） */
const kerbResult = (tags = {}, kerb = null) => ({
  type: 'node',
  id: 1,
  tags,
  bf: { kind: 'node', tactile: null, lengthM: null, kerb, hasSound: false, hasVibration: false, geometry: [135.0, 34.0] }
})

describe('kerbHeightClass', () => {
  it('bf.kerb=flush → flat（段差なし）', () => {
    expect(kerbHeightClass(kerbResult({}, 'flush'))).toBe('flat')
  })

  it('kerb:height が 0 → flat（高さが登録されていればそれが優先）', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0' }, null))).toBe('flat')
    // 高さ0が登録されていれば、bf.kerb が raised であっても flat
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0' }, 'raised'))).toBe('flat')
  })

  it('kerb:height が 0 より大で 0.03 以下 → low（低め）', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0.01' }, null))).toBe('low')
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0.02' }, null))).toBe('low')
  })

  it('kerb:height が 0.03（境界値）→ low', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0.03' }, null))).toBe('low')
  })

  it('kerb:height が 0.03 より大 → high（高め）', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0.031' }, null))).toBe('high')
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '0.05' }, null))).toBe('high')
  })

  it('高さが未記録の場合は bf.kerb=lowered → low', () => {
    expect(kerbHeightClass(kerbResult({}, 'lowered'))).toBe('low')
  })

  it('単位付きの高さもメートルに換算して判定する', () => {
    expect(kerbHeightClass(kerbResult({ 'kerb:height': '30 mm' }, 'raised'))).toBe('low')
    expect(kerbHeightClass(kerbResult({ 'kerb:height': '3.1 cm' }, 'lowered'))).toBe('high')
  })

  it('高さが未記録の場合は bf.kerb=raised → high', () => {
    expect(kerbHeightClass(kerbResult({}, 'raised'))).toBe('high')
  })

  it('flush/lowered/raised 以外の kerb 値（例: cut）→ unknown', () => {
    expect(kerbHeightClass(kerbResult({}, 'cut'))).toBe('unknown')
  })

  it('barrier=kerb のみ（kerb 値・高さとも未記録）→ unknown', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb' }, null))).toBe('unknown')
  })

  it('kerb:height が数値解釈不可なら kerb 値で判定にフォールバックする', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': 'abc' }, 'flush'))).toBe('flat')
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '' }, 'lowered'))).toBe('low')
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': 'abc' }, null))).toBe('unknown')
  })

  it('kerb:height が負数（不正値）なら unknown', () => {
    expect(kerbHeightClass(kerbResult({ barrier: 'kerb', 'kerb:height': '-1' }, null))).toBe('unknown')
  })

  it('tags.kerb のみ（bf.kerb が null）でも判定される', () => {
    const r = kerbResult({ barrier: 'kerb', kerb: 'raised' }, null)
    expect(kerbHeightClass(r)).toBe('high')
  })

  it('縁石でない要素は null を返す', () => {
    // 歩道ウェイ（bf は持つが縁石ではない）
    expect(kerbHeightClass({ type: 'way', id: 2, tags: { highway: 'footway' }, bf: { kind: 'way', tactile: 'yes', kerb: null } })).toBeNull()
    // 案内信号ノード（bf は持つが縁石ではない）
    expect(kerbHeightClass({ type: 'node', id: 3, tags: { 'traffic_signals:sound': 'yes' }, bf: { kind: 'node', kerb: null, hasSound: true, hasVibration: false } })).toBeNull()
    // bf を持たないPOI
    expect(kerbHeightClass({ type: 'node', id: 4, tags: { amenity: 'cafe' } })).toBeNull()
  })

  it('undefined / 空オブジェクトでもクラッシュしない', () => {
    expect(kerbHeightClass(undefined)).toBeNull()
    expect(kerbHeightClass({})).toBeNull()
  })
})

describe('tactileStatus', () => {
  it('未登録（null）→ null', () => {
    expect(tactileStatus(standard(kerbNode))).toBeNull()
  })
})

describe('lengthLabel', () => {
  it('node は null', () => {
    expect(lengthLabel(standard(kerbNode))).toBeNull()
  })
})

describe('signalLabels', () => {
  it('無ければ空配列', () => {
    expect(signalLabels(standard(kerbNode))).toEqual([])
  })
})

describe('filterByBbox', () => {
  // 検索範囲: 135.0–135.1 (lon) / 34.0–34.1 (lat)
  const bbox = { south: 34.0, west: 135.0, north: 34.1, east: 135.1 }

  const makeWay = (geometry, id = 100) => standard({
    ...footway,
    osmId: `way/${id}`,
    geometry
  })
  const makeNode = (lon, lat, id = 200) => standard({
    ...kerbNode,
    osmId: `node/${id}`,
    geometry: [lon, lat]
  })
  const makeRelation = (lon, lat, id = 400) => standard({
    ...facilityRelation,
    osmId: `relation/${id}`,
    geometry: [lon, lat]
  })

  it('範囲外（完全に外側）のウェイは落ちる', () => {
    const out = filterByBbox([makeWay([[135.2, 34.2], [135.3, 34.2]])], bbox)
    expect(out).toHaveLength(0)
  })

  it('境界を横切るウェイ（両端が範囲外だが線分がbboxと交差）は残る', () => {
    // lat 34.05 の水平線: lon 134.9 → 135.2 は bbox の西・東境界をまたぐ
    const out = filterByBbox([makeWay([[134.9, 34.05], [135.2, 34.05]])], bbox)
    expect(out).toHaveLength(1)
    expect(out[0].id).toBe(100)
  })

  it('いずれかの頂点が範囲内のウェイは残る', () => {
    const out = filterByBbox([makeWay([[135.05, 34.05], [135.3, 34.3]])], bbox)
    expect(out).toHaveLength(1)
  })

  it('完全に外側のウェイが混ざる場合は外側のみが落ちる', () => {
    const out = filterByBbox([
      makeWay([[135.0, 34.05], [135.05, 34.05]], 101),  // 範囲内 → 残る
      makeWay([[135.2, 34.05], [135.2, 34.5]], 102)     // lon 135.2 は常に範囲外 → 落ちる
    ], bbox)
    expect(out.map((r) => r.id)).toEqual([101])
  })

  it('範囲外のノードは落ちる', () => {
    const out = filterByBbox([makeNode(135.2, 34.2)], bbox)
    expect(out).toHaveLength(0)
  })

  it('範囲内のノードは残る', () => {
    const out = filterByBbox([makeNode(135.05, 34.05)], bbox)
    expect(out).toHaveLength(1)
    expect(out[0].lon).toBe(135.05)
  })

  it('通常POIのウェイ（bf無し）は中心点で判定する: 範囲内は残り、範囲外は落ちる', () => {
    const poiIn = { type: 'way', id: 300, lat: 34.05, lon: 135.05, tags: { amenity: 'cafe', name: '範囲内カフェ' } }
    const poiOut = { type: 'way', id: 301, lat: 34.5, lon: 135.5, tags: { amenity: 'cafe', name: '範囲外カフェ' } }
    const out = filterByBbox([poiIn, poiOut], bbox)
    expect(out.map((r) => r.id)).toEqual([300])
  })

  it('通常POIのノードも中心点（座標）で判定する', () => {
    const poiNode = { type: 'node', id: 302, lat: 34.05, lon: 135.05, tags: { amenity: 'restaurant' } }
    expect(filterByBbox([poiNode], bbox)).toHaveLength(1)
  })

  it('境界上のノードは残る（境界を含む）', () => {
    const out = filterByBbox([makeNode(135.0, 34.0, 201)], bbox)
    expect(out).toHaveLength(1)
  })

  it('(#70) relation は中心点（center）で判定する: 範囲内は残り、範囲外は落ちる', () => {
    const out = filterByBbox([makeRelation(135.05, 34.05), makeRelation(135.2, 34.2, 401)], bbox)
    expect(out).toHaveLength(1)
    expect(out[0].osmId).toBe('relation/400')
  })

  it('(#70) 境界上の relation は残る（境界を含む）', () => {
    const out = filterByBbox([makeRelation(135.1, 34.1, 402)], bbox)
    expect(out).toHaveLength(1)
  })

  it('ウェイは頂点平均（近似中心）ではなく線分で判定する', () => {
    // 西・南・東の外側を回り込む V 字型ウェイ。
    // 頂点平均は (135.05, 34.0) で bbox 内（境界を含む）に入るが、
    // いかなる頂点も bbox 内になく、線分も bbox と交差しないため落とす。
    const geom = [[134.9, 34.05], [135.05, 33.9], [135.2, 34.05]]
    const way = makeWay(geom)
    // 平均中心が bbox 内（境界上）であることを確認（平均で判定すると残る）
    expect(way.lon).toBeCloseTo(135.05, 10)
    expect(way.lat).toBeCloseTo(34.0, 10)
    const out = filterByBbox([way], bbox)
    expect(out).toHaveLength(0)
  })

  it('混在した結果を正しく切り取る（範囲外ウェイ・範囲外ノードが落ちる）', () => {
    const out = filterByBbox([
      makeWay([[135.2, 34.2], [135.3, 34.2]], 100),      // 外 → 落ちる
      makeWay([[134.9, 34.05], [135.2, 34.05]], 101),    // 横切り → 残る
      makeNode(135.2, 34.2, 200),                        // 外 → 落ちる
      makeNode(135.05, 34.05, 201)                       // 内 → 残る
    ], bbox)
    expect(out.map((r) => r.osmId)).toEqual(['way/101', 'node/201'])
  })

  it('空配列・undefined は空配列を返す', () => {
    expect(filterByBbox([], bbox)).toEqual([])
    expect(filterByBbox(undefined, bbox)).toEqual([])
  })

  it('bbox が無効な場合はフィルタせずそのまま返す', () => {
    const results = [makeNode(135.2, 34.2)]
    expect(filterByBbox(results, null)).toBe(results)
    // 縮退bbox（south >= north）は無効
    expect(filterByBbox(results, { south: 34.2, west: 135.0, north: 34.0, east: 135.1 })).toBe(results)
  })
})

// ===== (#70) 3グループ分類（barrierFreeGroup） =====

describe('barrierFreeGroup (#70)', () => {
  it.each([
    [{ highway: 'elevator' }, 'equipment'],
    [{ parking_space: 'disabled' }, 'equipment'],
    [{ 'ramp:wheelchair': 'yes' }, 'equipment'],
    [{ 'ramp:wheelchair': 'no' }, 'facility'],
    [{ 'ramp:wheelchair': 'left' }, 'facility'],
    [{ highway: 'steps' }, 'reference'],
    [{ barrier: 'kerb' }, 'reference'],
    [{ kerb: 'yes' }, 'reference'],
    [{ highway: 'footway' }, 'reference'],
    [{ highway: 'path' }, 'reference'],
    [{ highway: 'pedestrian' }, 'reference'],
    [{ highway: 'crossing' }, 'reference'],
    [{ amenity: 'toilets' }, 'facility'],
    [{ amenity: 'cafe' }, 'facility'],
    [{}, 'facility']
  ])(
    'tags=%j → %s',
    (tags, expected) => {
      expect(barrierFreeGroup({ tags, bf: { kind: 'node', hasSound: false, hasVibration: false } })).toBe(expected)
    }
  )

  it('エレベーターの node は equipment', () => {
    expect(barrierFreeGroup(standard({ ...kerbNode, osmId: 'node/900', tags: { highway: 'elevator' } }))).toBe('equipment')
  })

  it('#70: highway=steps の way は ramp:wheelchair=yes でも「階段」と「reference」（ラベルと分類が一致）', () => {
    const r = standard({ ...footway, osmId: 'way/205', tags: { highway: 'steps', 'ramp:wheelchair': 'yes' } })
    expect(barrierFreeTypeLabel(r)).toBe('階段')
    expect(barrierFreeGroup(r)).toBe('reference')
  })

  it('案内信号（hasSound）の node は reference', () => {
    expect(barrierFreeGroup(standard(soundNode))).toBe('reference')
  })

  it('振動案内信号（hasVibration）の node は reference', () => {
    expect(barrierFreeGroup(standard({ ...soundNode, hasVibration: true, hasSound: false }))).toBe('reference')
  })

  it('bf が無い通常POI（facility）は facility（影響しない判定）', () => {
    expect(barrierFreeGroup({ type: 'node', id: 1, tags: { amenity: 'restaurant' } })).toBe('facility')
  })

  it('(#70) 車いす属性のある施設 relation は facility', () => {
    expect(barrierFreeGroup(standard(facilityRelation))).toBe('facility')
  })

  it('(#70) 車いす属性のある施設 node は facility で、wheelchair の状態は tags に保持される', () => {
    const r = standard({ ...kerbNode, osmId: 'node/901', tags: { name: 'カフェ', wheelchair: 'limited' } })
    expect(barrierFreeGroup(r)).toBe('facility')
    expect(wheelchairState(r.tags)).toBe('limited')
  })

  it('undefined / null でもクラッシュせず facility', () => {
    expect(barrierFreeGroup(undefined)).toBe('facility')
    expect(barrierFreeGroup(null)).toBe('facility')
  })
})

// ===== tactilePavingState / hasBarrierFreeFeature（点字ブロック・バリアフリー要素判定） =====

describe('tactilePavingState（点字ブロックの状態分類）', () => {
  it("tactile_paving = yes は 'yes'", () => {
    expect(tactilePavingState({ tags: { tactile_paving: 'yes' } })).toBe('yes')
    expect(tactilePavingState({ tags: { tactile_paving: 'yes' }, bf: { tactile: 'yes' } })).toBe('yes')
  })

  it("tactile_paving = separate は 'yes'（bf.tactile が null でもタグで判定）", () => {
    expect(tactilePavingState({ tags: { tactile_paving: 'separate' }, bf: { tactile: null } })).toBe('yes')
  })

  it("tactile_paving = no は 'no'", () => {
    expect(tactilePavingState({ tags: { tactile_paving: 'no' }, bf: { tactile: 'no' } })).toBe('no')
  })

  it("タグが無い（bf.tactile も null）は 'unknown'（未記録）", () => {
    expect(tactilePavingState({ tags: { highway: 'footway' }, bf: { tactile: null } })).toBe('unknown')
    expect(tactilePavingState({ tags: { highway: 'footway' } })).toBe('unknown')
  })

  it("tags 優先（tags が 'separate' なら bf.tactile が null でも 'yes'）", () => {
    expect(tactilePavingState({ tags: { tactile_paving: 'yes' }, bf: { tactile: null } })).toBe('yes')
  })

  it("上記以外に記録されている値（unknown 等）は 'other'", () => {
    expect(tactilePavingState({ tags: { tactile_paving: 'unknown' } })).toBe('other')
  })

  it('undefined / null / 空オブジェクトでもクラッシュせず未記録', () => {
    expect(tactilePavingState(undefined)).toBe('unknown')
    expect(tactilePavingState(null)).toBe('unknown')
    expect(tactilePavingState({})).toBe('unknown')
  })
})

describe('hasBarrierFreeFeature（バリアフリー要素があるもの判定）', () => {
  it('点字ブロック（yes / separate）は true', () => {
    expect(hasBarrierFreeFeature({ tags: { highway: 'footway', tactile_paving: 'yes' }, bf: { tactile: 'yes' } })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { highway: 'footway', tactile_paving: 'separate' }, bf: { tactile: null } })).toBe(true)
  })

  it('縁石（barrier=kerb / kerb タグ / bf.kerb）は true', () => {
    expect(hasBarrierFreeFeature({ tags: { barrier: 'kerb' }, bf: { kerb: null } })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { kerb: 'yes' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: {}, bf: { kerb: 'flush' } })).toBe(true)
  })

  it('音声・振動案内信号（traffic_signals:sound / vibration = yes、bf のフラグ）は true', () => {
    expect(hasBarrierFreeFeature({ tags: { 'traffic_signals:sound': 'yes' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { 'traffic_signals:vibration': 'yes' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: {}, bf: { hasSound: true } })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: {}, bf: { hasVibration: true } })).toBe(true)
  })

  it('エレベーター（highway=elevator）は true', () => {
    expect(hasBarrierFreeFeature({ tags: { highway: 'elevator' }, bf: {} })).toBe(true)
  })

  it('スロープ（ramp:wheelchair タグあり・no 除く）は true', () => {
    expect(hasBarrierFreeFeature({ tags: { 'ramp:wheelchair': 'yes' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { 'ramp:wheelchair': 'no' }, bf: {} })).toBe(false)
  })

  it('車椅子対応（wheelchair = yes / designated / limited）は true、no は false', () => {
    expect(hasBarrierFreeFeature({ tags: { wheelchair: 'yes' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { wheelchair: 'designated' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { wheelchair: 'limited' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { wheelchair: 'no' }, bf: {} })).toBe(false)
  })

  it('車椅子トイレ（toilets:wheelchair = yes）は true、no は false', () => {
    expect(hasBarrierFreeFeature({ tags: { 'toilets:wheelchair': 'yes' }, bf: {} })).toBe(true)
    expect(hasBarrierFreeFeature({ tags: { 'toilets:wheelchair': 'no' }, bf: {} })).toBe(false)
  })

  it('単なる歩道・階段・未記録は false', () => {
    expect(hasBarrierFreeFeature({ tags: { highway: 'footway' }, bf: { tactile: null, kerb: null } })).toBe(false)
    expect(hasBarrierFreeFeature({ tags: { highway: 'steps' }, bf: {} })).toBe(false)
    expect(hasBarrierFreeFeature({ tags: { highway: 'footway', tactile_paving: 'no' }, bf: { tactile: 'no' } })).toBe(false)
    expect(hasBarrierFreeFeature({ tags: { amenity: 'cafe' }, bf: {} })).toBe(false)
  })

  it('信号・音・振動が no の要素は false', () => {
    expect(hasBarrierFreeFeature({ tags: { 'traffic_signals:sound': 'no', 'traffic_signals:vibration': 'no' }, bf: { hasSound: false, hasVibration: false } })).toBe(false)
  })

  it('undefined / null / 空オブジェクトでもクラッシュせず false', () => {
    expect(hasBarrierFreeFeature(undefined)).toBe(false)
    expect(hasBarrierFreeFeature(null)).toBe(false)
    expect(hasBarrierFreeFeature({})).toBe(false)
  })
})

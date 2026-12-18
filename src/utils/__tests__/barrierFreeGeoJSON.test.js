/**
 * (#62) バリアフリー検索 — 第4ピース: 地図描画用GeoJSON変換のテスト
 *
 * - way: bf.geometry（[[lon, lat], ...]）を LineString として使う
 * - node: bf.geometry（[lon, lat]）を Point として使う
 * - 描画に使えるジオメトリが無い要素は除外
 * - properties: key / kind / name / tactile(way) / role(node)
 */
import { describe, it, expect } from 'vitest'
import {
  barrierFreeToMapGeoJSON,
  roleOf,
  newElementType,
  TACTILE_LINE_COLORS,
  NODE_ROLE_COLORS,
  BF_NEW_ELEMENT_COLORS,
  PASSABILITY_COLORS,
  PASSABILITY_GRADIENTS,
  passabilityOf,
  rampGradientDirection
} from '../barrierFreeGeoJSON'

// toStandardResults（barrierFreeResults.js）の出力形状を模した標準結果
const wayResult = (id, tags, tactile, geometry) => ({
  id,
  type: 'way',
  tags,
  lat: 34.67,
  lon: 135.48,
  name: tags.name || null,
  osmId: `way/${id}`,
  bf: { kind: 'way', tactile, lengthM: 100, kerb: null, hasSound: false, hasVibration: false, geometry }
})

const nodeResult = (id, tags, { kerb = null, hasSound = false, hasVibration = false, tactile = null, geometry = [135.48, 34.67] } = {}) => ({
  id,
  type: 'node',
  tags,
  lat: geometry[1],
  lon: geometry[0],
  name: tags.name || null,
  osmId: `node/${id}`,
  bf: { kind: 'node', tactile, lengthM: null, kerb, hasSound, hasVibration, geometry }
})

// (#70) 対応施設（車いす属性のある施設）の relation: geometry は center の1点
const relationResult = (id, tags, { geometry = [135.48, 34.67] } = {}) => ({
  id,
  type: 'relation',
  tags,
  lat: geometry[1],
  lon: geometry[0],
  name: tags.name || null,
  osmId: `relation/${id}`,
  bf: { kind: 'relation', tactile: null, lengthM: null, kerb: null, hasSound: false, hasVibration: false, geometry }
})

describe('barrierFreeToMapGeoJSON', () => {
  it('way は bf.geometry を LineString として変換する（近似中心点は使わない）', () => {
    const geom = [[135.48, 34.67], [135.481, 34.671], [135.482, 34.672]]
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway', tactile_paving: 'yes' }, 'yes', geom)])
    expect(fc.type).toBe('FeatureCollection')
    expect(fc.features).toHaveLength(1)
    const f = fc.features[0]
    expect(f.geometry).toEqual({ type: 'LineString', coordinates: geom })
    expect(f.properties).toEqual({ key: 'way/1', kind: 'way', name: null, tactile: 'yes', pass: 'good', route: true })
  })

  it('tactile_paving = separate の way は route: true になる（経路として強調）', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway', tactile_paving: 'separate' }, null, [[135.48, 34.67], [135.481, 34.67]])])
    expect(fc.features[0].properties.route).toBe(true)
  })

  it('highway=pedestrian の way も footway と同じく LineString で描画される', () => {
    const geom = [[135.48, 34.67], [135.481, 34.671], [135.482, 34.672]]
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'pedestrian', tactile_paving: 'yes' }, 'yes', geom)])
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].geometry).toEqual({ type: 'LineString', coordinates: geom })
    expect(fc.features[0].properties.pass).toBe('good')
  })

  it('area=yes の pedestrian（閉じたウェイ・広場）も破綻せず輪郭の LineString になる', () => {
    // 広場: 始点と終点が同じ閉じたウェイ。面ではなく輪郭の LineString として描画される
    const closed = [[135.48, 34.67], [135.481, 34.67], [135.481, 34.671], [135.48, 34.67], [135.48, 34.67]]
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'pedestrian', area: 'yes' }, null, closed)])
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].geometry.type).toBe('LineString')
    expect(fc.features[0].geometry.coordinates).toEqual(closed)
    expect(fc.features[0].properties.kind).toBe('way')
  })

  it('tactile_paving タグが無い way は route プロパティを持たない', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(2, { highway: 'footway' }, null, [[135.48, 34.67], [135.481, 34.67]])])
    expect('route' in fc.features[0].properties).toBe(false)
  })

  it('tactile_paving = no の way は route プロパティを持たない', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(3, { highway: 'footway', tactile_paving: 'no' }, 'no', [[135.48, 34.67], [135.481, 34.67]])])
    expect('route' in fc.features[0].properties).toBe(false)
  })

  it('node には route プロパティが付かない', () => {
    const fc = barrierFreeToMapGeoJSON([nodeResult(1, { 'traffic_signals:sound': 'yes', tactile_paving: 'yes' }, { hasSound: true, geometry: [135.5, 34.7] })])
    expect('route' in fc.features[0].properties).toBe(false)
  })

  it('way の tactile が未記録（null）でも properties.tactile は null になる', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(2, { highway: 'path' }, null, [[135.48, 34.67], [135.481, 34.67]])])
    expect(fc.features[0].properties.tactile).toBeNull()
    expect(fc.features[0].properties.kind).toBe('way')
  })

  it('way の name タグが properties.name に入る', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(3, { highway: 'footway', name: 'テスト歩道' }, 'no', [[135.48, 34.67], [135.481, 34.67]])])
    expect(fc.features[0].properties.name).toBe('テスト歩道')
  })

  it('頂点が2点未満の way は除外される（LineString として描画できない）', () => {
    const fc = barrierFreeToMapGeoJSON([
      wayResult(1, { highway: 'footway' }, 'yes', [[135.48, 34.67]]),
      wayResult(2, { highway: 'footway' }, 'yes', [])
    ])
    expect(fc.features).toHaveLength(0)
  })

  it('node は bf.geometry を Point として変換する', () => {
    const fc = barrierFreeToMapGeoJSON([nodeResult(1, { 'traffic_signals:sound': 'yes' }, { hasSound: true, geometry: [135.5, 34.7] })])
    expect(fc.features).toHaveLength(1)
    const f = fc.features[0]
    expect(f.geometry).toEqual({ type: 'Point', coordinates: [135.5, 34.7] })
    expect(f.properties).toEqual({ key: 'node/1', kind: 'node', name: null, role: 'signal', pass: null })
  })

  it('座標が無い node は除外される', () => {
    const fc = barrierFreeToMapGeoJSON([nodeResult(1, { barrier: 'kerb' }, { kerb: 'cut', geometry: [] })])
    expect(fc.features).toHaveLength(0)
  })

  it('(#70) relation は中心点を Point として変換する（node と同じ扱い）', () => {
    const fc = barrierFreeToMapGeoJSON([relationResult(1, { name: '駅前ビル', wheelchair: 'yes' }, { geometry: [135.5, 34.7] })])
    expect(fc.features).toHaveLength(1)
    const f = fc.features[0]
    expect(f.geometry).toEqual({ type: 'Point', coordinates: [135.5, 34.7] })
    expect(f.properties).toEqual({ key: 'relation/1', kind: 'node', name: '駅前ビル', role: 'other', pass: 'unknown' })
  })

  it('(#70) 座標が無い relation は除外される', () => {
    const fc = barrierFreeToMapGeoJSON([relationResult(1, { wheelchair: 'yes' }, { geometry: [] })])
    expect(fc.features).toHaveLength(0)
  })

  it('way と node が混在しても両方変換される', () => {
    const fc = barrierFreeToMapGeoJSON([
      wayResult(1, { highway: 'footway' }, 'yes', [[135.48, 34.67], [135.481, 34.671]]),
      nodeResult(2, { 'traffic_signals:vibration': 'yes' }, { hasVibration: true })
    ])
    expect(fc.features.map((f) => f.geometry.type)).toEqual(['LineString', 'Point'])
    expect(fc.features.map((f) => f.properties.key)).toEqual(['way/1', 'node/2'])
  })

  it('空配列・非配列入力は空の FeatureCollection を返す', () => {
    expect(barrierFreeToMapGeoJSON([])).toEqual({ type: 'FeatureCollection', features: [] })
    expect(barrierFreeToMapGeoJSON(undefined)).toEqual({ type: 'FeatureCollection', features: [] })
  })

  it('bf フィールドが無い要素は除外される（標準結果形状でなければ描画しない）', () => {
    const fc = barrierFreeToMapGeoJSON([{ id: 9, type: 'node', tags: { amenity: 'cafe' }, lat: 34.67, lon: 135.48, name: null }])
    expect(fc.features).toHaveLength(0)
  })

  it('施設結果のみ（bf 無し）のときは専用ソース用GeoJSONが空になる', () => {
    const pois = [
      { id: 100, type: 'node', tags: { amenity: 'cafe', name: '喫茶店A' }, lat: 34.67, lon: 135.48, name: '喫茶店A' },
      { id: 101, type: 'node', tags: { shop: 'supermarket' }, lat: 34.671, lon: 135.481, name: null },
      { id: 102, type: 'way', tags: { building: 'yes' }, lat: 34.672, lon: 135.482, name: 'ビルB' }
    ]
    // 施設検索の結果を誤って専用ソースに渡しても Feature は1件も生まれない
    expect(barrierFreeToMapGeoJSON(pois)).toEqual({ type: 'FeatureCollection', features: [] })
  })

  it('線・点の仕分けは bf.kind に基づく（r.type ではなく）', () => {
    // bf.kind = 'way' の項目は 3点ジオメトリで LineString になる
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway' }, 'yes', [[135.48, 34.67], [135.481, 34.67], [135.482, 34.67]])])
    expect(fc.features[0].geometry.type).toBe('LineString')
    expect(fc.features[0].properties.kind).toBe('way')
    expect(fc.features[0].properties.tactile).toBe('yes')

    // bf.kind = 'node' の項目は Point になる
    const fc2 = barrierFreeToMapGeoJSON([nodeResult(2, { barrier: 'kerb' }, { kerb: 'low' })])
    expect(fc2.features[0].geometry.type).toBe('Point')
    expect(fc2.features[0].properties.kind).toBe('node')
  })

  it('tactile の値は yes / no / null の3値のみ（その他・undefined は null）', () => {
    const geom = [[135.48, 34.67], [135.481, 34.67]]
    const tactileOf = (t) => barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway' }, t, geom)]).features[0].properties.tactile
    expect(tactileOf('yes')).toBe('yes')
    expect(tactileOf('no')).toBe('no')
    expect(tactileOf(null)).toBeNull()
    expect(tactileOf(undefined)).toBeNull()
    expect(tactileOf('maybe')).toBeNull()
  })

  it('T1追加対象（way）には properties.newType が付与される', () => {
    const geom = [[135.48, 34.67], [135.481, 34.67]]
    const cases = [
      [{ highway: 'elevator' }, 'elevator'],
      [{ highway: 'steps' }, 'steps'],
      [{ amenity: 'toilets' }, 'toilets'],
      [{ parking_space: 'disabled' }, 'parking'],
      [{ 'ramp:wheelchair': 'yes' }, 'ramp']
    ]
    for (const [tags, expected] of cases) {
      const fc = barrierFreeToMapGeoJSON([wayResult(1, tags, null, geom)])
      expect(fc.features[0].properties.newType).toBe(expected)
    }
  })

  it('既存の歩道・縁石・案内信号には newType は付与されない', () => {
    const geom = [[135.48, 34.67], [135.481, 34.67]]
    expect(barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway' }, 'yes', geom)]).features[0].properties.newType).toBeUndefined()
    expect(barrierFreeToMapGeoJSON([wayResult(1, { highway: 'path' }, null, geom)]).features[0].properties.newType).toBeUndefined()
    expect(barrierFreeToMapGeoJSON([nodeResult(1, { barrier: 'kerb' }, { kerb: 'low' })]).features[0].properties.newType).toBeUndefined()
    expect(barrierFreeToMapGeoJSON([nodeResult(1, { 'traffic_signals:sound': 'yes' }, { hasSound: true })]).features[0].properties.newType).toBeUndefined()
  })

  it('T1追加対象（node）には properties.newType が付与される', () => {
    const cases = [
      [{ highway: 'elevator' }, 'elevator'],
      [{ amenity: 'toilets' }, 'toilets'],
      [{ parking_space: 'disabled' }, 'parking'],
      [{ 'ramp:wheelchair': 'yes' }, 'ramp']
    ]
    for (const [tags, expected] of cases) {
      const fc = barrierFreeToMapGeoJSON([nodeResult(1, tags, {})])
      expect(fc.features[0].properties.newType).toBe(expected)
    }
  })
})

describe('newElementType（T1追加対象の種別）', () => {
  it('5つの追加対象をそれぞれ種別で返す', () => {
    expect(newElementType({ tags: { highway: 'elevator' } })).toBe('elevator')
    expect(newElementType({ tags: { highway: 'steps' } })).toBe('steps')
    expect(newElementType({ tags: { amenity: 'toilets' } })).toBe('toilets')
    expect(newElementType({ tags: { parking_space: 'disabled' } })).toBe('parking')
    expect(newElementType({ tags: { 'ramp:wheelchair': 'yes' } })).toBe('ramp')
    expect(newElementType({ tags: { 'ramp:wheelchair': 'no' } })).toBe('ramp')
  })

  it('既存の歩道・縁石・案内信号・横断歩道は null', () => {
    expect(newElementType({ tags: { highway: 'footway' } })).toBeNull()
    expect(newElementType({ tags: { highway: 'path' } })).toBeNull()
    expect(newElementType({ tags: { barrier: 'kerb' } })).toBeNull()
    expect(newElementType({ tags: { 'traffic_signals:sound': 'yes' } })).toBeNull()
    expect(newElementType({ tags: { highway: 'crossing' } })).toBeNull()
    expect(newElementType({ tags: {} })).toBeNull()
    expect(newElementType(null)).toBeNull()
    expect(newElementType({})).toBeNull()
  })
})

describe('roleOf（ノードの役割）', () => {
  it('横断歩道の線と点を識別する', () => {
    const { features } = barrierFreeToMapGeoJSON([
      wayResult(1, { highway: 'footway', footway: 'crossing' }, 'yes', [[135.48, 34.67], [135.49, 34.68]]),
      nodeResult(2, { highway: 'crossing' }),
    ])
    expect(features[0].properties.crossing).toBe(true)
    // (#73) way の中点アイコンは features[1]、node は features[2] になる
    const node = features.find((f) => f.properties.key === 'node/2')
    expect(node.properties.role).toBe('crossing')
  })

  it('hasSound または hasVibration のみなら signal', () => {
    expect(roleOf(nodeResult(1, { 'traffic_signals:sound': 'yes' }, { hasSound: true, hasVibration: true }))).toBe('signal')
    expect(roleOf(nodeResult(1, { 'traffic_signals:vibration': 'yes' }, { hasVibration: true }))).toBe('signal')
  })

  it('barrier=kerb か kerb タグのみなら kerb', () => {
    expect(roleOf(nodeResult(1, { barrier: 'kerb' }, {}))).toBe('kerb')
    expect(roleOf(nodeResult(1, { kerb: 'low' }, { kerb: 'low' }))).toBe('kerb')
  })

  it('kerb と signal の両方あるものは kerb+signal', () => {
    // 音声案内ノードに kerb タグもある（同一ノードの重複排除で両方になるケース）
    expect(roleOf(nodeResult(1, { barrier: 'kerb', 'traffic_signals:sound': 'yes' }, { kerb: 'cut', hasSound: true, hasVibration: true }))).toBe('kerb+signal')
    expect(roleOf(nodeResult(1, { kerb: 'low', 'traffic_signals:vibration': 'yes' }, { kerb: 'low', hasVibration: true }))).toBe('kerb+signal')
  })

  it('どちらもなければ other', () => {
    expect(roleOf(nodeResult(1, { traffic_signals: 'yes' }, {}))).toBe('other')
    expect(roleOf(null)).toBe('other')
  })
})

describe('passabilityOf（通りやすさ判定）', () => {
  const geom = [[135.48, 34.67], [135.481, 34.67]]

  it('歩道: wheelchair=no → hard', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', wheelchair: 'no' }, null, geom))).toBe('hard')
  })

  it('歩道: wheelchair=limited → caution', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', wheelchair: 'limited' }, null, geom))).toBe('caution')
  })

  it('歩道: tactile_paving=no → caution', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', tactile_paving: 'no' }, 'no', geom))).toBe('caution')
  })

  it('歩道: 勾配が8%以上 → caution', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', incline: '10' }, null, geom))).toBe('caution')
    expect(passabilityOf(wayResult(1, { highway: 'footway', incline: '-10' }, null, geom))).toBe('caution')
  })

  it('歩道: 勾配が8%未満（7%）なら caution にならない', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', incline: '7' }, null, geom))).toBe('unknown')
  })

  it('歩道: wheelchair=yes → good', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', wheelchair: 'yes' }, null, geom))).toBe('good')
  })

  it('歩道: wheelchair=designated → good', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', wheelchair: 'designated' }, null, geom))).toBe('good')
  })

  it('歩道: tactile_paving=yes → good', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway', tactile_paving: 'yes' }, 'yes', geom))).toBe('good')
  })

  it('歩道: 情報なし → unknown', () => {
    expect(passabilityOf(wayResult(1, { highway: 'footway' }, null, geom))).toBe('unknown')
  })

  it('歩行者専用道路（highway=pedestrian）も footway と同じ判定', () => {
    expect(passabilityOf(wayResult(1, { highway: 'pedestrian', wheelchair: 'no' }, null, geom))).toBe('hard')
    expect(passabilityOf(wayResult(1, { highway: 'pedestrian', tactile_paving: 'yes' }, 'yes', geom))).toBe('good')
    expect(passabilityOf(wayResult(1, { highway: 'pedestrian' }, null, geom))).toBe('unknown')
  })

  it('縁石/横断歩道: kerb=flush → good', () => {
    expect(passabilityOf(nodeResult(1, { barrier: 'kerb', kerb: 'flush' }, { kerb: 'flush' }))).toBe('good')
  })

  it('縁石/横断歩道: kerb=lowered → good', () => {
    expect(passabilityOf(nodeResult(1, { barrier: 'kerb', kerb: 'lowered' }, { kerb: 'lowered' }))).toBe('good')
  })

  it('縁石/横断歩道: kerb=raised → hard', () => {
    expect(passabilityOf(nodeResult(1, { barrier: 'kerb', kerb: 'raised' }, { kerb: 'raised' }))).toBe('hard')
  })

  it('縁石/横断歩道: kerb=rolled → caution', () => {
    expect(passabilityOf(nodeResult(1, { barrier: 'kerb', kerb: 'rolled' }, { kerb: 'rolled' }))).toBe('caution')
  })

  it('縁石/横断歩道: kerb=その他（cut）→ unknown', () => {
    expect(passabilityOf(nodeResult(1, { barrier: 'kerb', kerb: 'cut' }, { kerb: 'cut' }))).toBe('unknown')
  })

  it('縁石/横断歩道: 縁石の情報なし → unknown', () => {
    expect(passabilityOf(nodeResult(1, { highway: 'crossing' }, {}))).toBe('unknown')
  })

  it('階段: hard（一律）', () => {
    expect(passabilityOf(wayResult(1, { highway: 'steps' }, null, geom))).toBe('hard')
  })

  it('スロープ: wheelchair=no → hard', () => {
    expect(passabilityOf(wayResult(1, { 'ramp:wheelchair': 'yes', wheelchair: 'no' }, null, geom))).toBe('hard')
  })

  it('スロープ: wheelchair=limited → caution', () => {
    expect(passabilityOf(wayResult(1, { 'ramp:wheelchair': 'yes', wheelchair: 'limited' }, null, geom))).toBe('caution')
  })

  it('スロープ: 勾配が8%以上 → caution', () => {
    expect(passabilityOf(wayResult(1, { 'ramp:wheelchair': 'yes', incline: '10' }, null, geom))).toBe('caution')
  })

  it('スロープ: それ以外 → good', () => {
    expect(passabilityOf(wayResult(1, { 'ramp:wheelchair': 'yes' }, null, geom))).toBe('good')
  })

  it('対応施設（elevator/toilets/parking）は null', () => {
    expect(passabilityOf(wayResult(1, { highway: 'elevator' }, null, geom))).toBe(null)
    expect(passabilityOf(nodeResult(1, { amenity: 'toilets' }, {}))).toBe(null)
    expect(passabilityOf(nodeResult(1, { parking_space: 'disabled' }, {}))).toBe(null)
  })

  it('案内信号（role: signal）は null', () => {
    expect(passabilityOf(nodeResult(1, { 'traffic_signals:sound': 'yes' }, { hasSound: true }))).toBe(null)
  })
})

describe('rampGradientDirection（スロープの向き）', () => {
  it('incline=up → up', () => {
    expect(rampGradientDirection({ incline: 'up' })).toBe('up')
  })
  it('incline=down → down', () => {
    expect(rampGradientDirection({ incline: 'down' })).toBe('down')
  })
  it('正の数値 → up', () => {
    expect(rampGradientDirection({ incline: '5' })).toBe('up')
    expect(rampGradientDirection({ incline: '10' })).toBe('up')
  })
  it('負の数値 → down', () => {
    expect(rampGradientDirection({ incline: '-5' })).toBe('down')
    expect(rampGradientDirection({ incline: '-10' })).toBe('down')
  })
  it('0 → null', () => {
    expect(rampGradientDirection({ incline: '0' })).toBe(null)
  })
  it('未登録・空・非数値 → null', () => {
    expect(rampGradientDirection({})).toBe(null)
    expect(rampGradientDirection({ incline: '' })).toBe(null)
    expect(rampGradientDirection({ incline: 'steep' })).toBe(null)
  })
})

describe('GeoJSON の pass / gradient プロパティ', () => {
  const geom = [[135.48, 34.67], [135.481, 34.67]]

  it('way に pass を付与する（点字ブロックあり → good）', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway', tactile_paving: 'yes' }, 'yes', geom)])
    expect(fc.features[0].properties.pass).toBe('good')
  })

  it('スロープに gradient（up/down）を付与する', () => {
    const up = barrierFreeToMapGeoJSON([wayResult(1, { 'ramp:wheelchair': 'yes', incline: 'up' }, null, geom)])
    expect(up.features[0].properties.gradient).toBe('up')
    const down = barrierFreeToMapGeoJSON([wayResult(1, { 'ramp:wheelchair': 'yes', incline: 'down' }, null, geom)])
    expect(down.features[0].properties.gradient).toBe('down')
    const pos = barrierFreeToMapGeoJSON([wayResult(1, { 'ramp:wheelchair': 'yes', incline: '5' }, null, geom)])
    expect(pos.features[0].properties.gradient).toBe('up')
    const neg = barrierFreeToMapGeoJSON([wayResult(1, { 'ramp:wheelchair': 'yes', incline: '-5' }, null, geom)])
    expect(neg.features[0].properties.gradient).toBe('down')
  })

  it('向きの分からないスロープには gradient を付与しない', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { 'ramp:wheelchair': 'yes' }, null, geom)])
    expect(fc.features[0].properties.gradient).toBeUndefined()
  })

  it('非スロープ（歩道）には gradient を付与しない', () => {
    const fc = barrierFreeToMapGeoJSON([wayResult(1, { highway: 'footway', incline: 'up' }, null, geom)])
    expect(fc.features[0].properties.gradient).toBeUndefined()
  })
})

describe('色定数（凡例・レイヤ定義の共有）', () => {
  it('BF_NEW_ELEMENT_COLORS は 3つの16進カラーを持ち、互いに異なる', () => {
    expect(Object.keys(BF_NEW_ELEMENT_COLORS).sort()).toEqual(['elevator', 'parking', 'toilets'])
    for (const v of Object.values(BF_NEW_ELEMENT_COLORS)) expect(v).toMatch(/^#[0-9a-f]{6}$/i)
    expect(new Set(Object.values(BF_NEW_ELEMENT_COLORS)).size).toBe(3)
  })

  it('BF_NEW_ELEMENT_COLORS は既存の色（点字ブロック・役割）と重複しない', () => {
    const existing = new Set([...Object.values(TACTILE_LINE_COLORS), ...Object.values(NODE_ROLE_COLORS)])
    for (const v of Object.values(BF_NEW_ELEMENT_COLORS)) {
      expect(existing.has(v)).toBe(false)
    }
  })

  it('PASSABILITY_COLORS の値が仕様通り', () => {
    expect(PASSABILITY_COLORS).toEqual({
      good: '#16a34a',
      caution: '#f59e0b',
      hard: '#dc2626',
      unknown: '#64748b'
    })
  })

  it('PASSABILITY_GRADIENTS の値が仕様通り（薄い/濃いペア）', () => {
    expect(PASSABILITY_GRADIENTS).toEqual({
      good: ['#86efac', '#15803d'],
      caution: ['#fde68a', '#b45309'],
      hard: ['#fca5a5', '#b91c1c']
    })
  })
})

import { describe, it, expect } from 'vitest'
import {
  bundleSidewalkWays, bundleRegisteredWays, isBundleableWay,
  BUNDLEABLE_HIGHWAYS, REGISTERED_LINK_MAX_M
} from '../barrierFreeBundles'
import { haversineKm } from '../nearbyCandidates'

// 共通結果形状（toStandardResults 出力）のウェイを作るヘルパー
function makeWay({ osmId, geometry, tags = {}, name = null, lengthM }) {
  return {
    id: parseInt(String(osmId).split('/')[1], 10),
    type: 'way',
    tags,
    lat: geometry.length > 0 ? geometry[0][1] : null,
    lon: geometry.length > 0 ? geometry[0][0] : null,
    name,
    osmId,
    bf: {
      kind: 'way',
      tactile: tags.tactile_paving === 'yes' || tags.tactile_paving === 'no'
        ? tags.tactile_paving : null,
      lengthM,
      kerb: null,
      hasSound: false,
      hasVibration: false,
      geometry
    }
  }
}

const footway = (tags = {}) => ({ highway: 'footway', ...tags })

describe('isBundleableWay', () => {
  it('highway=footway / path / pedestrian の geometry 付きウェイのみ対象', () => {
    expect(isBundleableWay(makeWay({
      osmId: 'way/1', geometry: [[0, 0], [0, 1]], tags: { highway: 'footway' }
    }))).toBe(true)
    expect(isBundleableWay(makeWay({
      osmId: 'way/2', geometry: [[0, 0], [0, 1]], tags: { highway: 'path' }
    }))).toBe(true)
    expect(isBundleableWay(makeWay({
      osmId: 'way/3', geometry: [[0, 0], [0, 1]], tags: { highway: 'pedestrian' }
    }))).toBe(true)
    // エレベーター・階段・トイレ等の way は束ねない
    expect(isBundleableWay(makeWay({
      osmId: 'way/4', geometry: [[0, 0], [0, 1]], tags: { highway: 'elevator' }
    }))).toBe(false)
    expect(isBundleableWay(makeWay({
      osmId: 'way/5', geometry: [[0, 0], [0, 1]], tags: { highway: 'steps' }
    }))).toBe(false)
    // node は対象外
    expect(isBundleableWay({ type: 'node', tags: { highway: 'footway' }, bf: { geometry: [0, 0] } })).toBe(false)
    // geometry が無い・頂点不足は対象外
    expect(isBundleableWay(makeWay({ osmId: 'way/6', geometry: [], tags: { highway: 'footway' } }))).toBe(false)
    expect(isBundleableWay(makeWay({ osmId: 'way/7', geometry: [[0, 0]], tags: { highway: 'footway' } }))).toBe(false)
    expect(isBundleableWay(null)).toBe(false)
  })

  it('BUNDLEABLE_HIGHWAYS は footway / path / pedestrian', () => {
    expect(BUNDLEABLE_HIGHWAYS).toEqual(['footway', 'path', 'pedestrian'])
  })
})

describe('bundleSidewalkWays — 束ねの条件', () => {
  it('端点が一致する同種別・同tactileのウェイが1束ねになる', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway({ tactile_paving: 'yes' }), lengthM: 15
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]],
      tags: footway({ tactile_paving: 'yes' }), lengthM: 15
    })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
    expect(bundles[0].totalLengthM).toBe(30)
    expect(new Set(bundles[0].wayIds)).toEqual(new Set(['way/1', 'way/2']))
    expect(bundles[0].highway).toBe('footway')
    expect(bundles[0].typeLabel).toBe('歩道')
    expect(bundles[0].tactile).toBe('yes')
  })

  it('tactile_paving が違うウェイは束ねない', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway({ tactile_paving: 'yes' })
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]],
      tags: footway({ tactile_paving: 'no' })
    })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles).toHaveLength(2)
    expect(bundles.every((x) => x.segmentCount === 1)).toBe(true)
  })

  it('highway 種別が違うウェイは束ねない（端点一致でも）', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: { highway: 'footway' }
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]],
      tags: { highway: 'path' }
    })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles).toHaveLength(2)
    expect(bundles.map((x) => x.highway).sort()).toEqual(['footway', 'path'])
  })

  it('tactile_paving 未記録と yes は別キー（束ねない）', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: { highway: 'footway' }
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]],
      tags: footway({ tactile_paving: 'yes' })
    })
    expect(bundleSidewalkWays([a, b], null)).toHaveLength(2)
  })

  it('端点が一致しないウェイは束ねない', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway()
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7005, 35.7005], [139.7006, 35.7006]],
      tags: footway()
    })
    expect(bundleSidewalkWays([a, b], null)).toHaveLength(2)
  })

  it('ウェイの向きが逆（終点→始点）でも端点一致で束ねる', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway()
    })
    // b は a の終点から始まっている（逆向きに記述されたウェイ）
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7002, 35.7002], [139.7001, 35.7001]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
  })

  it('3ウェイの連鎖が1束ねになる', () => {
    const a = makeWay({ osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]], tags: footway() })
    const b = makeWay({ osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]], tags: footway() })
    const c = makeWay({ osmId: 'way/3', geometry: [[139.7002, 35.7002], [139.7003, 35.7003]], tags: footway() })
    const bundles = bundleSidewalkWays([a, b, c], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(3)
    expect(bundles[0].wayIds).toHaveLength(3)
  })

  it('枝分かれ（1点に3ウェイ接続）も1束ねになる', () => {
    const a = makeWay({ osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]], tags: footway() })
    const b = makeWay({ osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7001, 35.7002]], tags: footway() })
    const c = makeWay({ osmId: 'way/3', geometry: [[139.7001, 35.7001], [139.7000, 35.7002]], tags: footway() })
    const bundles = bundleSidewalkWays([a, b, c], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(3)
  })

  it('閉じた輪郭ウェイ（始点=終点）が隣接ウェイと束ねる', () => {
    const ring = makeWay({
      osmId: 'way/1',
      geometry: [[139.7, 35.7], [139.7001, 35.7], [139.7001, 35.7001], [139.7, 35.7]],
      tags: footway()
    })
    const a = makeWay({
      osmId: 'way/2', geometry: [[139.7, 35.7], [139.6999, 35.7001]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([ring, a], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
  })
})

describe('bundleSidewalkWays — 束ね結果のフィールド', () => {
  it('代表座標は検索中心からの最寄り頂点、距離もその頂点までの距離', () => {
    // center に近い頂点は way/2 の [139.7002, 35.7001]
    const center = { lat: 35.70015, lon: 139.70025 }
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway()
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7001]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([a, b], center)
    expect(bundles).toHaveLength(1)
    const bundle = bundles[0]
    expect(bundle.representative).toEqual({ lat: 35.7001, lon: 139.7002 })
    expect(bundle.distanceKm).toBeCloseTo(
      haversineKm(center.lat, center.lon, 35.7001, 139.7002), 10
    )
    expect(bundle.segmentCount).toBe(2)
  })

  it('検索中心が無い場合は最初の頂点が代表座標・距離は null', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([a], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].representative).toEqual({ lat: 35.7, lon: 139.7 })
    expect(bundles[0].distanceKm).toBeNull()
  })

  it('名前があれば構成ウェイの最初の非空 name、無ければ null', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway(), name: '中央通り歩道'
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles[0].name).toBe('中央通り歩道')

    const c = makeWay({
      osmId: 'way/3', geometry: [[139.8, 35.8], [139.8001, 35.8001]],
      tags: footway()
    })
    const noName = bundleSidewalkWays([c], null)
    expect(noName[0].name).toBeNull()
  })

  it('合計延長は各ウェイの lengthM 合計（丸め）', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway(), lengthM: 14.6
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.7001, 35.7001], [139.7002, 35.7002]],
      tags: footway(), lengthM: 14.6
    })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles[0].totalLengthM).toBe(29)
  })

  it('bf.lengthM が無い場合はジオメトリから計算する', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([a], null)
    const expected = Math.round(haversineKm(35.7, 139.7, 35.7, 139.7001) * 1000)
    expect(bundles[0].totalLengthM).toBe(expected)
    expect(bundles[0].totalLengthM).toBeGreaterThan(0)
  })

  it('種別ラベル: path→歩行者用通路 / pedestrian→歩行者専用道路', () => {
    const p = makeWay({ osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]], tags: { highway: 'path' } })
    const d = makeWay({ osmId: 'way/2', geometry: [[139.8, 35.8], [139.8001, 35.8001]], tags: { highway: 'pedestrian' } })
    const bundles = bundleSidewalkWays([p, d], null)
    expect(bundles.map((x) => x.typeLabel).sort()).toEqual(['歩行者専用道路', '歩行者用通路'])
  })
})

describe('bundleSidewalkWays — 入力処理', () => {
  it('way 以外の要素（node / relation）は無視される', () => {
    const node = { type: 'node', id: 1, tags: { highway: 'footway' }, bf: { geometry: [139.7, 35.7] } }
    const w = makeWay({ osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]], tags: footway() })
    const bundles = bundleSidewalkWays([node, w], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].wayIds).toEqual(['way/1'])
  })

  it('重複 osmId は1件にまとめる', () => {
    const w = makeWay({ osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]], tags: footway() })
    const bundles = bundleSidewalkWays([w, w], null)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(1)
    expect(bundles[0].wayIds).toEqual(['way/1'])
  })

  it('空入力・不正入力は空配列', () => {
    expect(bundleSidewalkWays([], null)).toEqual([])
    expect(bundleSidewalkWays(null, null)).toEqual([])
    expect(bundleSidewalkWays(undefined)).toEqual([])
  })

  it('束ねがない場合はウェイごとに1束ね（単独束ね）になる', () => {
    const a = makeWay({ osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]], tags: footway() })
    const b = makeWay({ osmId: 'way/2', geometry: [[139.8, 35.8], [139.8001, 35.8001]], tags: footway() })
    const bundles = bundleSidewalkWays([a, b], null)
    expect(bundles).toHaveLength(2)
    expect(bundles.every((x) => x.segmentCount === 1)).toBe(true)
  })

  it('distanceKm 昇順に並ぶ', () => {
    const center = { lat: 35.7, lon: 139.7 }
    const near = makeWay({ osmId: 'way/9', geometry: [[139.7002, 35.70005], [139.7003, 35.70005]], tags: footway() })
    const far = makeWay({ osmId: 'way/1', geometry: [[139.71, 35.71], [139.7101, 35.7101]], tags: footway() })
    const bundles = bundleSidewalkWays([far, near], center)
    expect(bundles).toHaveLength(2)
    expect(bundles[0].wayIds).toEqual(['way/9'])
    expect(bundles[0].distanceKm).toBeLessThan(bundles[1].distanceKm)
  })
})

describe('bundleSidewalkWays — snapM（許容誤差付き端点一致）', () => {
  it('snapM=0 では微妙にズレた端点は束ねない', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway()
    })
    // 端点が約0.2mずれている（1e-6 度量子化では別グリッド）
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.700102, 35.700102], [139.7002, 35.7002]],
      tags: footway()
    })
    expect(bundleSidewalkWays([a, b], null, { snapM: 0 })).toHaveLength(2)
  })

  it('snapM=2 なら2m以内のズレも束ねる', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway()
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.700102, 35.700102], [139.7002, 35.7002]],
      tags: footway()
    })
    const bundles = bundleSidewalkWays([a, b], null, { snapM: 2 })
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
  })

  it('snapM=2 でも束ねキーの違うウェイは束ねない', () => {
    const a = makeWay({
      osmId: 'way/1', geometry: [[139.7, 35.7], [139.7001, 35.7001]],
      tags: footway({ tactile_paving: 'yes' })
    })
    const b = makeWay({
      osmId: 'way/2', geometry: [[139.700102, 35.700102], [139.7002, 35.7002]],
      tags: footway({ tactile_paving: 'no' })
    })
    expect(bundleSidewalkWays([a, b], null, { snapM: 2 })).toHaveLength(2)
  })
})

// ----- (bf-way-bundle-books) 登録済みウェイの束ね -----

// 登録アイテム（スクラップブック・公開マップの形）のウェイを作るヘルパー。
// geometry は持たない（代表点 lat/lon のみ）
function makeRegisteredWay({ osmId, lat, lon, tags = {}, name = null, bookId = 'default' }) {
  return {
    type: 'way',
    id: parseInt(String(osmId).split('/')[1], 10),
    name,
    lat,
    lon,
    tags,
    bookId,
    memo: '',
    rating: 0
  }
}

const regFootway = (tags = {}) => ({ highway: 'footway', ...tags })

describe('bundleRegisteredWays — 束ねの条件', () => {
  it('代表点が近い同束ねキーのウェイが1束ねになる（出力形状も bundleSidewalkWays と同じ）', () => {
    // 経度 0.0005° ≒ 56m（緯度35.7度）
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway({ tactile_paving: 'yes' }), name: '駅前歩道' })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7005, tags: regFootway({ tactile_paving: 'yes' }) })
    const bundles = bundleRegisteredWays([a, b])
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
    expect(bundles[0].highway).toBe('footway')
    expect(bundles[0].typeLabel).toBe('歩道')
    expect(bundles[0].tactile).toBe('yes')
    expect(new Set(bundles[0].wayIds)).toEqual(new Set(['way/1', 'way/2']))
    expect(bundles[0].name).toBe('駅前歩道')
    // geometry・検索中心が無いので総延長・距離は不明（null）
    expect(bundles[0].totalLengthM).toBeNull()
    expect(bundles[0].distanceKm).toBeNull()
    // 代表座標は全メンバーの代表点の重心
    expect(bundles[0].representative.lat).toBeCloseTo(35.7, 6)
    expect(bundles[0].representative.lon).toBeCloseTo(139.70025, 6)
  })

  it('single-linkage: A-B が近く B-C が近いなら A-C が遠くても同じ束ね', () => {
    // A-B ≒ 56m、B-C ≒ 56m、A-C ≒ 222m（> 150m）
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway() })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7005, tags: regFootway() })
    const c = makeRegisteredWay({ osmId: 'way/3', lat: 35.7, lon: 139.701, tags: regFootway() })
    const bundles = bundleRegisteredWays([a, b, c])
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(3)
  })

  it('代表点間 distance が REGISTERED_LINK_MAX_M（150m）超なら束ねない', () => {
    expect(REGISTERED_LINK_MAX_M).toBe(150)
    // 経度 0.002° ≒ 222m
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway() })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.702, tags: regFootway() })
    expect(bundleRegisteredWays([a, b])).toHaveLength(2)
  })

  it('linkMaxM オプション（大きい値なら遠くても束ねる・不正値は既定にフォールバック）', () => {
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway() })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.702, tags: regFootway() })
    expect(bundleRegisteredWays([a, b], { linkMaxM: 300 })).toHaveLength(1)
    // 0 や負の値は既定値にフォールバック
    expect(bundleRegisteredWays([a, b], { linkMaxM: 0 })).toHaveLength(2)
    expect(bundleRegisteredWays([a, b], { linkMaxM: -5 })).toHaveLength(2)
  })

  it('highway 種別・tactile_paving が違うウェイは束ねない', () => {
    const foot = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway({ tactile_paving: 'yes' }) })
    const path = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7001, tags: { highway: 'path', tactile_paving: 'yes' } })
    const noTactile = makeRegisteredWay({ osmId: 'way/3', lat: 35.7, lon: 139.7001, tags: regFootway({ tactile_paving: 'no' }) })
    const bundles = bundleRegisteredWays([foot, path, noTactile])
    expect(bundles).toHaveLength(3)
  })

  it('tactile_paving が未設定でも same キー（未記録）として束ねる', () => {
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway() })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7001, tags: regFootway() })
    const bundles = bundleRegisteredWays([a, b])
    expect(bundles).toHaveLength(1)
    expect(bundles[0].tactile).toBeNull()
  })

  it('pedestrian / path も対象（highway 種別ラベルが対応する）', () => {
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: { highway: 'pedestrian' } })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7001, tags: { highway: 'pedestrian' } })
    const c = makeRegisteredWay({ osmId: 'way/3', lat: 35.7, lon: 139.8, tags: { highway: 'path' } })
    const d = makeRegisteredWay({ osmId: 'way/4', lat: 35.7, lon: 139.8001, tags: { highway: 'path' } })
    const bundles = bundleRegisteredWays([a, b, c, d])
    expect(bundles).toHaveLength(2)
    expect(bundles.map((x) => x.typeLabel).sort()).toEqual(['歩行者専用道路', '歩行者用通路'])
  })
})

describe('bundleRegisteredWays — 対象外・重複・並び', () => {
  it('node・束ね対象外 highway・座標無し・null は無視される', () => {
    const near = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway() })
    const near2 = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7001, tags: regFootway() })
    const node = { type: 'node', id: 3, lat: 35.7, lon: 139.7, tags: { highway: 'footway' } }
    const steps = makeRegisteredWay({ osmId: 'way/4', lat: 35.7, lon: 139.7, tags: { highway: 'steps' } })
    const noCoord = makeRegisteredWay({ osmId: 'way/5', lat: null, lon: 139.7, tags: regFootway() })
    const bundles = bundleRegisteredWays([near, near2, node, steps, noCoord, null])
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
  })

  it('同じウェイ（type/id）が複数冊子に登録されても1区間として数える', () => {
    const a1 = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway(), bookId: 'book-a' })
    const a2 = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway(), bookId: 'book-b' })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7001, tags: regFootway(), bookId: 'book-a' })
    const bundles = bundleRegisteredWays([a1, a2, b])
    expect(bundles).toHaveLength(1)
    expect(bundles[0].segmentCount).toBe(2)
    expect(bundles[0].wayIds).toEqual(['way/1', 'way/2'])
  })

  it('束ねは wayIds の辞書順に並ぶ（入力順に依らない）', () => {
    const a = makeRegisteredWay({ osmId: 'way/10', lat: 35.7, lon: 139.7, tags: regFootway() })
    const b = makeRegisteredWay({ osmId: 'way/11', lat: 35.7, lon: 139.7001, tags: regFootway() })
    const c = makeRegisteredWay({ osmId: 'way/2', lat: 35.8, lon: 139.8, tags: regFootway() })
    const d = makeRegisteredWay({ osmId: 'way/3', lat: 35.8, lon: 139.8001, tags: regFootway() })
    // 入力を交ぜる: 辞書順では 'way/10,way/11' < 'way/2,way/3'
    const bundles = bundleRegisteredWays([c, a, d, b])
    expect(bundles).toHaveLength(2)
    expect(bundles[0].wayIds).toEqual(['way/10', 'way/11'])
    expect(bundles[1].wayIds).toEqual(['way/2', 'way/3'])
  })

  it('空入力・null・ウェイ0件は空配列', () => {
    expect(bundleRegisteredWays([])).toEqual([])
    expect(bundleRegisteredWays(null)).toEqual([])
    expect(bundleRegisteredWays(undefined)).toEqual([])
    expect(bundleRegisteredWays([{ type: 'node', id: 1, lat: 35.7, lon: 139.7, tags: {} }])).toEqual([])
  })

  it('name はメンバーのうち最初の非空の名前（無ければ null）', () => {
    const a = makeRegisteredWay({ osmId: 'way/1', lat: 35.7, lon: 139.7, tags: regFootway(), name: null })
    const b = makeRegisteredWay({ osmId: 'way/2', lat: 35.7, lon: 139.7001, tags: regFootway(), name: '川沿い歩道' })
    const bundles = bundleRegisteredWays([a, b])
    expect(bundles[0].name).toBe('川沿い歩道')
    const c = makeRegisteredWay({ osmId: 'way/3', lat: 35.8, lon: 139.8, tags: regFootway() })
    expect(bundleRegisteredWays([c])[0].name).toBeNull()
  })
})
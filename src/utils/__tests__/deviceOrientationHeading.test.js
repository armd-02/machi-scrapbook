import { describe, it, expect } from 'vitest'
import {
  normalizeHeadingDeg,
  toHeadingFromOrientation,
  destinationPoint,
  headingConeCoords,
  headingConeFeature,
  CONE_RADIUS_M,
  CONE_SPREAD_DEG,
} from '../deviceOrientationHeading'

// 東京駅付近の座標（テスト用の基準点）
const LON = 139.7671
const LAT = 35.6812

// 緯度1度あたりの距離（度）: 180 / (pi * R)
const DEG_PER_M = 180 / (Math.PI * 6371008.8)

describe('normalizeHeadingDeg', () => {
  it('0〜360未満に正規化する', () => {
    expect(normalizeHeadingDeg(0)).toBe(0)
    expect(normalizeHeadingDeg(45)).toBe(45)
    expect(normalizeHeadingDeg(359.9)).toBeCloseTo(359.9)
  })

  it('360以上は wraps する', () => {
    expect(normalizeHeadingDeg(360)).toBe(0)
    expect(normalizeHeadingDeg(450)).toBe(90)
    expect(normalizeHeadingDeg(720)).toBe(0)
  })

  it('負角度は +360 して wraps する', () => {
    expect(normalizeHeadingDeg(-90)).toBe(270)
    expect(normalizeHeadingDeg(-30)).toBe(330)
    expect(normalizeHeadingDeg(-360)).toBe(0)
  })

  it('非数値は null', () => {
    expect(normalizeHeadingDeg(NaN)).toBe(null)
    expect(normalizeHeadingDeg(Infinity)).toBe(null)
    expect(normalizeHeadingDeg(-Infinity)).toBe(null)
    expect(normalizeHeadingDeg('90')).toBe(null)
    expect(normalizeHeadingDeg(null)).toBe(null)
    expect(normalizeHeadingDeg(undefined)).toBe(null)
  })
})

describe('toHeadingFromOrientation', () => {
  it('入力がなければ null', () => {
    expect(toHeadingFromOrientation(null)).toBe(null)
    expect(toHeadingFromOrientation(undefined)).toBe(null)
    expect(toHeadingFromOrientation({})).toBe(null)
  })

  it('iOS: webkitCompassHeading は北からの時計回し角をそのまま使う', () => {
    expect(toHeadingFromOrientation({ webkitCompassHeading: 0 })).toBe(0)
    expect(toHeadingFromOrientation({ webkitCompassHeading: 90 })).toBe(90)
    expect(toHeadingFromOrientation({ webkitCompassHeading: 270 })).toBe(270)
  })

  it('iOS: webkitCompassHeading も正規化する', () => {
    expect(toHeadingFromOrientation({ webkitCompassHeading: -30 })).toBe(330)
    expect(toHeadingFromOrientation({ webkitCompassHeading: 450 })).toBe(90)
  })

  it('alpha は北から反時計回りの角なので 360 - alpha に変換する', () => {
    expect(toHeadingFromOrientation({ alpha: 0 })).toBe(0)
    expect(toHeadingFromOrientation({ alpha: 90 })).toBe(270)
    expect(toHeadingFromOrientation({ alpha: 180 })).toBe(180)
    expect(toHeadingFromOrientation({ alpha: 350 })).toBe(10)
  })

  it('webkitCompassHeading が優先（alpha より信頼できる向き情報）', () => {
    expect(toHeadingFromOrientation({ webkitCompassHeading: 100, alpha: 10 })).toBe(100)
  })

  it('webkitCompassHeading が非数値なら alpha にフォールバックする', () => {
    expect(toHeadingFromOrientation({ webkitCompassHeading: NaN, alpha: 45 })).toBe(315)
    expect(toHeadingFromOrientation({ webkitCompassHeading: null, alpha: 90 })).toBe(270)
  })

  it('alpha が非数値なら null（向き不明）', () => {
    expect(toHeadingFromOrientation({ alpha: null })).toBe(null)
    expect(toHeadingFromOrientation({ alpha: NaN })).toBe(null)
    expect(toHeadingFromOrientation({ alpha: '90' })).toBe(null)
  })
})

describe('destinationPoint', () => {
  it('北进（bearing 0）は緯度が増え経度は変わらない', () => {
    const [lon, lat] = destinationPoint([LON, LAT], 0, 1000)
    expect(lat).toBeCloseTo(LAT + 1000 * DEG_PER_M, 6)
    expect(lon).toBeCloseTo(LON, 6)
  })

  it('南进（bearing 180）は緯度が減る', () => {
    const [lon, lat] = destinationPoint([LON, LAT], 180, 1000)
    expect(lat).toBeCloseTo(LAT - 1000 * DEG_PER_M, 6)
    expect(lon).toBeCloseTo(LON, 6)
  })

  it('東进（bearing 90）は経度が増え緯度はほぼ変わらない', () => {
    const [lon, lat] = destinationPoint([LON, LAT], 90, 1000)
    const dLonDeg = (1000 / (6371008.8 * Math.cos((LAT * Math.PI) / 180))) * (180 / Math.PI)
    expect(lon).toBeCloseTo(LON + dLonDeg, 6)
    expect(lat).toBeCloseTo(LAT, 5)
  })

  it('西进（bearing 270）は経度が減る', () => {
    const [lon] = destinationPoint([LON, LAT], 270, 1000)
    const dLonDeg = (1000 / (6371008.8 * Math.cos((LAT * Math.PI) / 180))) * (180 / Math.PI)
    expect(lon).toBeCloseTo(LON - dLonDeg, 6)
  })

  it('距離0は始点そのまま', () => {
    const [lon, lat] = destinationPoint([LON, LAT], 123, 0)
    expect(lon).toBe(LON)
    expect(lat).toBeCloseTo(LAT, 10)
  })

  it('北へ進んだ後、南へ戻ると元の場所に戻る（往復）', () => {
    const [lonMid, latMid] = destinationPoint([LON, LAT], 0, 500)
    const [lonBack, latBack] = destinationPoint([lonMid, latMid], 180, 500)
    expect(latBack).toBeCloseTo(LAT, 6)
    expect(lonBack).toBeCloseTo(LON, 6)
  })
})

describe('headingConeCoords', () => {
  it('既定値（半径90m・開き角45度）の闭じたリングを返す', () => {
    const ring = headingConeCoords(LON, LAT, 0)
    // segments = ceil(45/10) = 5 → 頂点1 + 弧6 + 閉じ1 = 8点
    expect(ring).toHaveLength(8)
    expect(ring[0]).toEqual([LON, LAT])
    expect(ring[ring.length - 1]).toEqual([LON, LAT])
  })

  it('不正な入力は空配列', () => {
    expect(headingConeCoords(NaN, LAT, 0)).toEqual([])
    expect(headingConeCoords(LON, NaN, 0)).toEqual([])
    expect(headingConeCoords(LON, LAT, NaN)).toEqual([])
    expect(headingConeCoords(LON, LAT, 0, { radiusMeters: 0 })).toEqual([])
    expect(headingConeCoords(LON, LAT, 0, { radiusMeters: -10 })).toEqual([])
    expect(headingConeCoords(LON, LAT, 0, { spreadDeg: 0 })).toEqual([])
    expect(headingConeCoords(LON, LAT, 0, { spreadDeg: -10 })).toEqual([])
  })

  it('方位0（北）のコーンは弧の点がすべて北側', () => {
    const ring = headingConeCoords(LON, LAT, 0, { spreadDeg: 40 })
    for (const [, lat] of ring.slice(1, -1)) {
      expect(lat).toBeGreaterThan(LAT)
    }
    // 北軸に対して左右対称なので経度はほぼ変わらない
    for (const [lon] of ring.slice(1, -1)) {
      expect(lon).toBeCloseTo(LON, 2)
    }
  })

  it('方位180（南）のコーンは弧の点がすべて南側', () => {
    const ring = headingConeCoords(LON, LAT, 180, { spreadDeg: 40 })
    for (const [, lat] of ring.slice(1, -1)) {
      expect(lat).toBeLessThan(LAT)
    }
  })

  it('方位90（東）のコーンは弧の点がすべて東側', () => {
    // 開き角を狭めて弧点の緯度変動を最小限にする
    const ring = headingConeCoords(LON, LAT, 90, { spreadDeg: 10 })
    for (const [lon, lat] of ring.slice(1, -1)) {
      expect(lon).toBeGreaterThan(LON)
      expect(lat).toBeCloseTo(LAT, 2)
    }
  })

  it('方位270（西）のコーンは弧の点がすべて西側', () => {
    const ring = headingConeCoords(LON, LAT, 270, { spreadDeg: 10 })
    for (const [lon] of ring.slice(1, -1)) {
      expect(lon).toBeLessThan(LON)
    }
  })

  it('角度の wraps（350度など）でも正しく描画される', () => {
    const ring = headingConeCoords(LON, LAT, 350, { spreadDeg: 20 })
    expect(ring).toHaveLength(Math.ceil(20 / 10) + 1 + 2)
    // 北寄り（弧の中心が北）なので弧点は北側
    for (const [, lat] of ring.slice(1, -1)) {
      expect(lat).toBeGreaterThan(LAT)
    }
  })

  it('半径が2倍なら弧の北側への伸びも約2倍', () => {
    const small = headingConeCoords(LON, LAT, 0, { radiusMeters: 100, spreadDeg: 10 })
    const large = headingConeCoords(LON, LAT, 0, { radiusMeters: 200, spreadDeg: 10 })
    const reachSmall = Math.max(...small.map(([, lat]) => lat)) - LAT
    const reachLarge = Math.max(...large.map(([, lat]) => lat)) - LAT
    expect(reachLarge / reachSmall).toBeCloseTo(2, 3)
  })

  it('開き角が広いほど弧の分割也多くなる（36分割上限）', () => {
    const ring = headingConeCoords(LON, LAT, 0, { spreadDeg: 90 })
    expect(ring).toHaveLength(9 + 1 + 2) // ceil(90/10)=9 分割 → 弧点10 + 両端
    const ring360 = headingConeCoords(LON, LAT, 0, { spreadDeg: 360 })
    expect(ring360).toHaveLength(36 + 1 + 2) // 上限36分割
  })
})

describe('headingConeFeature', () => {
  it('Polygon の Feature を返す', () => {
    const feature = headingConeFeature(LON, LAT, 45)
    expect(feature.type).toBe('Feature')
    expect(feature.properties).toEqual({})
    expect(feature.geometry.type).toBe('Polygon')
    const [ring] = feature.geometry.coordinates
    expect(ring[0]).toEqual([LON, LAT])
    expect(ring.length).toBe(8)
  })

  it('ジオメトリが不正なときは null', () => {
    expect(headingConeFeature(LON, LAT, 0, { radiusMeters: 0 })).toBe(null)
    expect(headingConeFeature(LON, LAT, 0, { spreadDeg: 0 })).toBe(null)
    expect(headingConeFeature(LON, LAT, NaN)).toBe(null)
  })

  it('既定値は CONE_RADIUS_M / CONE_SPREAD_DEG と一致する', () => {
    expect(CONE_RADIUS_M).toBeGreaterThan(0)
    expect(CONE_SPREAD_DEG).toBeGreaterThan(0)
    const feature = headingConeFeature(LON, LAT, 0)
    const [ring] = feature.geometry.coordinates
    // 頂点から弧の端点までの距離が半径に近いこと（平面近似・数mの誤差許容）
    const [lon1, lat1] = ring[1]
    const distM = Math.hypot(
      (lon1 - LON) * 111194.9 * Math.cos((LAT * Math.PI) / 180),
      (lat1 - LAT) * 111194.9,
    )
    expect(Math.abs(distM - CONE_RADIUS_M)).toBeLessThan(5)
  })
})
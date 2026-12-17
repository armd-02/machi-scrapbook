import { describe, it, expect } from 'vitest'
import { convexHull, bookletHullGeometry, bookletPolygonsGeoJSON } from '../bookletPolygons'
import { bookThemeAccent } from '../bookThemes'

describe('convexHull', () => {
  it('内点と重複点を含んでも外周の頂点だけを保つ', () => {
    const hull = convexHull([
      [135.5, 34.7], // 左下
      [135.6, 34.7], // 右下
      [135.5, 34.8], // 左上
      [135.55, 34.75], // 内点（除かれる）
      [135.5, 34.7], // 重複（除かれる）
      [135.6, 34.8], // 右上
    ])
    expect(hull).toHaveLength(4)
    expect(hull).toContainEqual([135.5, 34.7])
    expect(hull).toContainEqual([135.6, 34.7])
    expect(hull).toContainEqual([135.5, 34.8])
    expect(hull).toContainEqual([135.6, 34.8])
    expect(hull).not.toContainEqual([135.55, 34.75])
  })

  it('全部一直線上の点は両端の2点に縮れる', () => {
    const hull = convexHull([[135.5, 34.7], [135.51, 34.71], [135.52, 34.72]])
    expect(hull).toEqual([[135.5, 34.7], [135.52, 34.72]])
  })

  it('同一点・空はそのまま', () => {
    expect(convexHull([])).toEqual([])
    expect(convexHull([[135.5, 34.7]])).toEqual([[135.5, 34.7]])
    expect(convexHull([[135.5, 34.7], [135.5, 34.7]])).toEqual([[135.5, 34.7]])
  })
})

describe('bookletHullGeometry', () => {
  it('座標なし・不正座標なら null', () => {
    expect(bookletHullGeometry(null)).toBeNull()
    expect(bookletHullGeometry([])).toBeNull()
    expect(bookletHullGeometry([[135.5, null], [null, 34.7]])).toBeNull()
  })

  it('施設1件は点（Point）', () => {
    expect(bookletHullGeometry([[135.5, 34.7]])).toEqual({
      type: 'Point',
      coordinates: [135.5, 34.7],
    })
  })

  it('施設2件は線（LineString）', () => {
    expect(bookletHullGeometry([[135.5, 34.7], [135.6, 34.75]])).toEqual({
      type: 'LineString',
      coordinates: [[135.5, 34.7], [135.6, 34.75]],
    })
  })

  it('施設4件（内点含む）は閉じた多角形（Polygon）', () => {
    const geometry = bookletHullGeometry([
      [135.5, 34.7],
      [135.6, 34.7],
      [135.6, 34.8],
      [135.5, 34.8],
      [135.55, 34.75], // 内点（除かれる）
    ])
    expect(geometry.type).toBe('Polygon')
    const ring = geometry.coordinates[0]
    expect(ring).toHaveLength(5) // 四角形の頂点4＋終点の repeat
    expect(ring[0]).toEqual(ring[4])
    expect(ring).not.toContainEqual([135.55, 34.75])
  })

  it('全部一直線上なら線（LineString）になる', () => {
    const geometry = bookletHullGeometry([[135.5, 34.7], [135.51, 34.71], [135.52, 34.72]])
    expect(geometry.type).toBe('LineString')
  })
})

describe('bookletPolygonsGeoJSON', () => {
  it('冊子ごとにテーマ色の付いた feature を作り、座標なしの冊子は除外する', () => {
    const fc = bookletPolygonsGeoJSON([
      { userid: '作者A', key: 'one', theme: 'sakura', points: [[135.5, 34.7], [135.6, 34.75]] },
      { userid: '作者B', key: 'two', theme: 'green', points: [] },
      { userid: '作者C', key: 'three', points: [[135.5, 34.7]] },
    ])
    expect(fc.type).toBe('FeatureCollection')
    expect(fc.features).toHaveLength(2)
    const one = fc.features[0]
    expect(one.properties).toEqual({ key: 'one', userid: '作者A', color: '#be5372', booklet: true })
    expect(one.geometry.type).toBe('LineString')
    const three = fc.features[1]
    expect(three.properties).toMatchObject({ key: 'three', color: '#a76821', booklet: true })
    expect(three.geometry.type).toBe('Point')
  })

  it('theme 未指定は natural のアクセント色に落ちる', () => {
    const fc = bookletPolygonsGeoJSON([{ userid: '作者A', key: 'one', points: [[135.5, 34.7]] }])
    expect(fc.features[0].properties.color).toBe('#a76821')
  })

  it('groups が null でも空 FeatureCollection を返す', () => {
    expect(bookletPolygonsGeoJSON(null)).toEqual({ type: 'FeatureCollection', features: [] })
  })
})

describe('bookThemeAccent', () => {
  it('テーマごとのアクセント色を返す（CSS の --book-accent と同じ値）', () => {
    expect(bookThemeAccent('natural')).toBe('#a76821')
    expect(bookThemeAccent('sakura')).toBe('#be5372')
    expect(bookThemeAccent('green')).toBe('#44865a')
    expect(bookThemeAccent('sky')).toBe('#397cb3')
    expect(bookThemeAccent('kraft')).toBe('#86532f')
    expect(bookThemeAccent('mono')).toBe('#555963')
    expect(bookThemeAccent(undefined)).toBe('#a76821') // 不正値は natural
  })
})